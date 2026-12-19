import { createHash, timingSafeEqual } from "crypto";
import { z } from "zod";

import type {
  AudioPayload,
  ChannelAdapter,
  ChannelTarget,
  InboundUpdate,
  IncomingEvent,
  OutgoingMessage,
  SettingCommand,
} from "../types";
import type { InlineButton, TelegramClient } from "./client";

export const TELEGRAM_CHANNEL = "telegram";
export const SECRET_HEADER = "x-telegram-bot-api-secret-token";

/** Voice notes larger than this are not fetched. */
const VOICE_MAX_BYTES = 10 * 1024 * 1024;
const BODY_MAX_CHARS = 64 * 1024;
const BUTTON_TITLE_MAX = 18;

const chatSchema = z.object({
  id: z.union([z.number(), z.string()]),
  type: z.string(),
});

const updateSchema = z.object({
  update_id: z.union([z.number(), z.string()]),
  message: z
    .object({
      message_id: z.number(),
      chat: chatSchema,
      text: z.string().optional(),
      voice: z.object({ file_id: z.string() }).optional(),
      // The emoji is read defensively: a malformed one must not drop the update.
      sticker: z.object({ emoji: z.unknown().optional() }).optional(),
    })
    .optional(),
  callback_query: z
    .object({
      id: z.string(),
      data: z.string().optional(),
      message: z
        .object({ message_id: z.number(), chat: chatSchema })
        .optional(),
    })
    .optional(),
});

const sha = (value: string) => createHash("sha256").update(value).digest();

/** Constant-time comparison of the header against the configured secret. */
export function secretMatches(
  presented: string | null,
  secret: string
): boolean {
  if (!presented) return false;
  return timingSafeEqual(sha(presented), sha(secret));
}

/** A link code: 6 digits (spaces allowed, "483 920"), or a legacy long code. */
const CODE = String.raw`(\d{3}\s?\d{3}|[A-Za-z0-9_-]{8,64})`;
const START = new RegExp(String.raw`^\/start(?:@\w+)?(?:\s+${CODE})?\s*$`);
const LINK = new RegExp(String.raw`^\/link(?:@\w+)?(?:\s+${CODE})?\s*$`);
const BARE_CODE = /^\d{3}\s?\d{3}$/;
const STOP = /^\/stop(?:@\w+)?\s*$/;
const COMMAND = /^\/(today|tasks|settings)(?:@\w+)?\s*$/;
const ADD = /^\/add(?:@\w+)?(?:\s+([\s\S]*))?$/;
const CALLBACK =
  /^(?:([dl]):([A-Za-z0-9_-]{1,64})(?::(\d{4})(\d{2})(\d{2}))?|([DL]):([A-Za-z0-9_-]{1,64}))$/;
const SETTING = /^s:(menu|mm|m:(\d{2})(\d{2})|e:([01])|p:([01])|ua|u)$/;

const compactCode = (code: string) => code.replace(/\s/g, "");

function eventOfText(text: string): IncomingEvent {
  const trimmed = text.trim();
  const start = START.exec(trimmed);
  if (start) {
    return start[1]
      ? { kind: "link", code: compactCode(start[1]) }
      : { kind: "help" };
  }
  const link = LINK.exec(trimmed);
  if (link) return { kind: "link", code: link[1] ? compactCode(link[1]) : "" };
  if (BARE_CODE.test(trimmed)) {
    return { kind: "link", code: compactCode(trimmed), bare: true };
  }
  if (STOP.test(trimmed)) return { kind: "unlink" };
  const command = COMMAND.exec(trimmed);
  if (command) {
    return {
      kind: "command",
      command: command[1] as "today" | "tasks" | "settings",
    };
  }
  const add = ADD.exec(trimmed);
  if (add) return { kind: "add", text: (add[1] ?? "").trim() };
  if (trimmed.startsWith("/")) return { kind: "help" };
  return { kind: "text", text };
}

function settingOfData(data: string): SettingCommand | null {
  const match = SETTING.exec(data);
  if (!match) return null;
  const [, op, hh, mm, evening, pause] = match;
  if (op === "menu") return { op: "menu" };
  if (op === "mm") return { op: "morning-menu" };
  if (op === "ua") return { op: "unlink-ask" };
  if (op === "u") return { op: "unlink" };
  if (hh !== undefined && mm !== undefined) {
    if (Number(hh) > 23 || Number(mm) > 59) return null;
    return { op: "morning", time: `${hh}:${mm}` };
  }
  if (evening !== undefined) return { op: "evening", on: evening === "1" };
  if (pause !== undefined) return { op: "pause", on: pause === "1" };
  return null;
}

function dataOfSetting(setting: SettingCommand): string {
  switch (setting.op) {
    case "menu":
      return "s:menu";
    case "morning-menu":
      return "s:mm";
    case "morning":
      return `s:m:${setting.time.replace(":", "")}`;
    case "evening":
      return `s:e:${setting.on ? 1 : 0}`;
    case "pause":
      return `s:p:${setting.on ? 1 : 0}`;
    case "unlink-ask":
      return "s:ua";
    case "unlink":
      return "s:u";
  }
}

/** The reference kept between the incoming update and the answer. */
interface Ref {
  /** The message a button sits on, to edit it. */
  m?: number;
  /** The button press to acknowledge. */
  c?: string;
}

const truncate = (value: string, max: number) =>
  value.length <= max ? value : `${value.slice(0, max - 1).trimEnd()}…`;

function keyboardOf(message: OutgoingMessage): InlineButton[][] {
  const rows: InlineButton[][] = [];
  const byTask = new Map<string, InlineButton[]>();
  for (const action of message.actions) {
    const row = byTask.get(action.taskId) ?? [];
    if (!byTask.has(action.taskId)) {
      byTask.set(action.taskId, row);
      rows.push(row);
    }
    row.push({
      text:
        action.action === "done"
          ? `Done: ${truncate(action.title, BUTTON_TITLE_MAX)}`
          : "Later",
      callback_data:
        action.scope === "task"
          ? `${action.action === "done" ? "D" : "L"}:${action.taskId}`
          : `${action.action === "done" ? "d" : "l"}:${action.taskId}${
              action.dateKey ? `:${action.dateKey.replace(/-/g, "")}` : ""
            }`,
    });
  }
  for (const controls of message.controls ?? []) {
    rows.push(
      controls.map((control) => ({
        text: control.label,
        callback_data: dataOfSetting(control.setting),
      }))
    );
  }
  return rows;
}

export function createTelegramAdapter(options: {
  client: TelegramClient;
  secret: string;
  /** Telegram file_id of the sticker sent after a task is done; unset = none. */
  doneStickerFileId?: string | null;
}): ChannelAdapter {
  const { client, secret, doneStickerFileId } = options;

  const celebrate = async (target: ChannelTarget, message: OutgoingMessage) => {
    if (!message.celebrate || !doneStickerFileId) return;
    // The sticker is a bonus: its failure never undoes the text confirmation.
    await client
      .sendSticker(target.externalChatId, doneStickerFileId)
      .catch(() => undefined);
  };

  return {
    channel: TELEGRAM_CHANNEL,

    verify(request) {
      return secretMatches(request.headers.get(SECRET_HEADER), secret);
    },

    async parseUpdate(request): Promise<InboundUpdate | null> {
      const raw = await request.text();
      if (raw.length > BODY_MAX_CHARS) return null;
      let json: unknown;
      try {
        json = JSON.parse(raw);
      } catch {
        return null;
      }
      const parsed = updateSchema.safeParse(json);
      if (!parsed.success) return null;
      const update = parsed.data;
      const externalUpdateId = String(update.update_id);

      const callback = update.callback_query;
      if (callback) {
        const chat = callback.message?.chat;
        if (!callback.data || !chat || chat.type !== "private") return null;
        const ref = JSON.stringify({
          m: callback.message?.message_id,
          c: callback.id,
        } satisfies Ref);
        const setting = settingOfData(callback.data);
        if (setting) {
          return {
            externalUpdateId,
            externalChatId: String(chat.id),
            event: { kind: "setting", setting },
            ref,
          };
        }
        const match = CALLBACK.exec(callback.data);
        if (!match) return null;
        if (match[6]) {
          return {
            externalUpdateId,
            externalChatId: String(chat.id),
            event: {
              kind: "action",
              action: match[6] === "D" ? "done" : "later",
              taskId: match[7],
              scope: "task",
            },
            ref,
          };
        }
        return {
          externalUpdateId,
          externalChatId: String(chat.id),
          event: {
            kind: "action",
            action: match[1] === "d" ? "done" : "later",
            taskId: match[2],
            ...(match[3]
              ? { dateKey: `${match[3]}-${match[4]}-${match[5]}` }
              : {}),
          },
          ref,
        };
      }

      const message = update.message;
      if (!message || message.chat.type !== "private") return null;
      const base = {
        externalUpdateId,
        externalChatId: String(message.chat.id),
      };
      if (message.voice) {
        return {
          ...base,
          event: { kind: "voice", voiceFileRef: message.voice.file_id },
        };
      }
      if (message.sticker) {
        const { emoji } = message.sticker;
        return {
          ...base,
          event: {
            kind: "sticker",
            ...(typeof emoji === "string" && emoji.trim()
              ? { emoji: emoji.trim() }
              : {}),
          },
        };
      }
      if (typeof message.text === "string" && message.text.trim()) {
        return { ...base, event: eventOfText(message.text) };
      }
      return null;
    },

    async ack(refText) {
      try {
        const ref = JSON.parse(refText) as Ref;
        if (ref.c) await client.answerCallbackQuery(ref.c);
      } catch {
        // Nothing to acknowledge.
      }
    },

    async send(
      target: ChannelTarget,
      message: OutgoingMessage,
      refText?: string
    ) {
      let ref: Ref = {};
      try {
        ref = refText ? (JSON.parse(refText) as Ref) : {};
      } catch {
        ref = {};
      }
      const keyboard = keyboardOf(message);
      // Stop the button's spinner whatever happens next.
      if (ref.c) await client.answerCallbackQuery(ref.c).catch(() => undefined);
      if (message.kind === "update" && ref.m !== undefined) {
        await client.editMessageText(
          target.externalChatId,
          ref.m,
          message.text,
          keyboard
        );
        await celebrate(target, message);
        return;
      }
      await client.sendMessage(target.externalChatId, message.text, keyboard);
      await celebrate(target, message);
    },

    async loadVoice(voiceFileRef): Promise<AudioPayload | null> {
      const file = await client.downloadFile(voiceFileRef, VOICE_MAX_BYTES);
      return file ? { bytes: file.bytes, mimeType: "audio/ogg" } : null;
    },
  };
}
