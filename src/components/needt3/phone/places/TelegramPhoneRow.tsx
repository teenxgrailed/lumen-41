"use client";

import { useState } from "react";

import {
  TELEGRAM_NAME,
  clock,
  formatCode,
  sendLine,
} from "../../connections/telegram";
import { copyCode, useTelegramLink } from "../../connections/useTelegramLink";
import { PkButton, PkSection, PkSheet } from "../kit";
import { PplRow, PplTile } from "./Parts";

/**
 * Telegram on the phone Connections screen: one `PplRow` like every other
 * service, under its own "Messengers" section. Connect opens the code under
 * the row (the 6 digits, Open Telegram, Copy, the clock) and the row turns to
 * "Connected" once the bot has seen the code. Same flow as the desktop card
 * (`useTelegramLink`).
 */
export function TelegramPhoneRow({
  configured,
  linked,
  onChanged,
}: {
  configured: boolean;
  linked: boolean;
  onChanged: () => Promise<unknown> | void;
}) {
  const [confirm, setConfirm] = useState(false);
  const { code, setCode, busy, left, expired, showing, makeCode, unlink } =
    useTelegramLink({ linked, onChanged });

  const meta = linked
    ? "Connected"
    : !configured
      ? "Not available yet"
      : showing && !expired
        ? `Code expires in ${clock(left)}`
        : showing
          ? "Code expired"
          : "Plan and tasks in your chat";

  const action = linked ? (
    <PkButton
      kind="chip"
      onClick={() => setConfirm(true)}
      data-ppl-tg-disconnect=""
    >
      Disconnect
    </PkButton>
  ) : !configured ? null : showing && !expired ? (
    <PkButton kind="chip" onClick={() => setCode(null)} data-ppl-tg-cancel="">
      Cancel
    </PkButton>
  ) : (
    <PkButton
      kind="chip"
      disabled={busy === "code"}
      onClick={() => void makeCode()}
      data-ppl-connect="telegram"
    >
      {busy === "code" ? "Connecting" : showing ? "New code" : "Connect"}
    </PkButton>
  );

  return (
    <PkSection title="Messengers" className="ppl-sec">
      <PplRow
        lead={<PplTile slug="telegram" />}
        tone={linked ? "on" : null}
        title={TELEGRAM_NAME}
        meta={meta}
        action={action}
        data={{
          "data-ppl-conn": "telegram",
          "data-state": linked ? "connected" : showing ? "code" : "none",
        }}
      />
      {showing && code && !expired ? (
        <div
          data-ppl-tg-panel=""
          style={{ display: "flex", flexDirection: "column", gap: 8 }}
        >
          <span
            className="ppl-row-title"
            data-ppl-tg-code=""
            style={{ fontFamily: "var(--font-mono)", letterSpacing: "0.14em" }}
          >
            {formatCode(code.code)}
          </span>
          <span className="ppl-row-meta">
            <span className="ppl-row-meta-text">{sendLine(code.deepLink)}</span>
          </span>
          <div style={{ display: "flex", gap: 8 }}>
            {code.deepLink ? (
              <PkButton
                kind="primary"
                small
                onClick={() =>
                  window.open(code.deepLink ?? "", "_blank", "noopener")
                }
                data-ppl-tg-open=""
              >
                Open Telegram
              </PkButton>
            ) : null}
            <PkButton
              small
              onClick={() => void copyCode(code.code)}
              data-ppl-tg-copy=""
            >
              Copy
            </PkButton>
          </div>
        </div>
      ) : null}
      <PkSheet
        open={confirm}
        onClose={() => setConfirm(false)}
        className="ppl-confirm"
        title="Disconnect Telegram?"
        meta="Needt stops messaging you in Telegram and the bot stops reading your messages. You can connect again at any time."
        footer={
          <>
            <PkButton onClick={() => setConfirm(false)}>Cancel</PkButton>
            <PkButton
              kind="primary"
              className="ppl-danger"
              disabled={busy === "unlink"}
              onClick={async () => {
                if (await unlink()) setConfirm(false);
              }}
              data-ppl-tg-confirm=""
            >
              Disconnect
            </PkButton>
          </>
        }
      />
    </PkSection>
  );
}
