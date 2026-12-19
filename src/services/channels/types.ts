/**
 * The vocabulary shared by the channel core and every messenger adapter. Nothing
 * here names a messenger: a channel is an opaque string, a chat is an opaque id.
 */

/** What a person can ask for in a channel, after the adapter has read it. */
export type IncomingEvent =
  | { kind: "text"; text: string }
  /** A voice note; the adapter fetches the audio when the core asks for it. */
  | { kind: "voice"; voiceFileRef: string }
  /** A sticker; only its emoji is read. Absent when the sticker has none. */
  | { kind: "sticker"; emoji?: string }
  | {
      kind: "action";
      action: PlanActionKind;
      taskId: string;
      /** The plan day (YYYY-MM-DD) of the message the control was pressed on. */
      dateKey?: string;
      /** "task": a control on the open-task list, not on a day plan. */
      scope?: ActionScope;
    }
  /** A read command: today's plan, the next open tasks, or the settings. */
  | { kind: "command"; command: ChannelCommand }
  /** Add one task with this title. Empty text asks what to add. */
  | { kind: "add"; text: string }
  /** A settings control was pressed. */
  | { kind: "setting"; setting: SettingCommand }
  /** Swap the task controls between Done and Later, on the same message. */
  | {
      kind: "view";
      later: boolean;
      scope: ActionScope;
      /** The plan day (YYYY-MM-DD) of a plan message. */
      dateKey?: string;
    }
  /** Link this chat to the account that made `code`. */
  | {
      kind: "link";
      code: string;
      /** Typed as bare digits: from a linked chat it is ordinary text. */
      bare?: boolean;
    }
  | { kind: "unlink" }
  /** Anything the bot does not understand, or a bare "start" without a code. */
  | { kind: "help" };

export type PlanActionKind = "done" | "later";

/** Where a done/later control sits: on a day plan (default) or the task list. */
export type ActionScope = "plan" | "task";

export type ChannelCommand = "today" | "tasks" | "settings";

/**
 * What a settings control asks for. Every change writes the same plan
 * settings the app's Settings screen writes.
 */
export type SettingCommand =
  /** Show the settings message. */
  | { op: "menu" }
  /** Show the morning time choices. */
  | { op: "morning-menu" }
  /** Set the morning plan time, "HH:MM". */
  | { op: "morning"; time: string }
  | { op: "evening"; on: boolean }
  /** Pause (true) or resume (false) both daily messages. */
  | { op: "pause"; on: boolean }
  /** Ask before unlinking. */
  | { op: "unlink-ask" }
  | { op: "unlink" };

/** A control that is not about one task (settings), for the adapter to label. */
export interface ChannelControl {
  label: string;
  setting: SettingCommand;
}

/** One planned task with the two things a person can do to it. */
export interface PlanAction {
  taskId: string;
  action: PlanActionKind;
  /** The task title, for the adapter to label its control. */
  title: string;
  /** The plan day (YYYY-MM-DD) the control belongs to, echoed back on a press. */
  dateKey?: string;
  /** "task" for a control on the open-task list; absent means the day plan. */
  scope?: ActionScope;
}

/**
 * What the core wants shown. `morning` and `evening` are the two daily touches;
 * `reply` answers a message; `update` replaces the message a control was
 * pressed on (when the adapter can) and otherwise is sent as a reply.
 */
export interface OutgoingMessage {
  kind: "morning" | "evening" | "reply" | "update";
  text: string;
  actions: PlanAction[];
  /** A task was just done: the adapter may add a celebratory sticker. */
  celebrate?: boolean;
  /** Rows of settings controls, shown under the task controls. */
  controls?: ChannelControl[][];
  /** The task controls show Later instead of Done. */
  later?: boolean;
}

/** An incoming update after an adapter translated it. */
export interface InboundUpdate {
  externalUpdateId: string;
  externalChatId: string;
  event: IncomingEvent;
  /**
   * An opaque handle the adapter wants back with the answer, for example the
   * message a control sits on. The core never looks inside it.
   */
  ref?: string;
}

/** Where a message goes. */
export interface ChannelTarget {
  channel: string;
  externalChatId: string;
}

export interface AudioPayload {
  bytes: Uint8Array;
  mimeType: string;
}

export interface ChannelAdapter {
  readonly channel: string;
  /** True only for a request that carries the channel's own secret. */
  verify(request: Request): boolean;
  /** Reads the request body; null for an update the bot does not handle. */
  parseUpdate(request: Request): Promise<InboundUpdate | null>;
  send(
    target: ChannelTarget,
    message: OutgoingMessage,
    ref?: string
  ): Promise<void>;
  /** Acknowledges a control press that gets no message back (stops its spinner). */
  ack?(ref: string): Promise<void>;
  /** Fetches the audio of a voice note, when the channel has any. */
  loadVoice?(voiceFileRef: string): Promise<AudioPayload | null>;
}
