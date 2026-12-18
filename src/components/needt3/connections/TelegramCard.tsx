"use client";

import { useState } from "react";

import { FiCheckCircle, FiCopy, FiExternalLink, FiPlus } from "react-icons/fi";

import { BrandIcon } from "../brand";
import { Sheet } from "../ctx/Sheet";
import { GlassCard } from "../scenes";
import { TELEGRAM_BLURB, clock, formatCode, sendLine } from "./telegram";
import { copyCode, useTelegramLink } from "./useTelegramLink";

export { POLL_MS } from "./useTelegramLink";

/**
 * Telegram on the Connections screen, built on the same glass card as every
 * other app (`Card` in ConnectionsScreen): the brand tile, the status pill, a
 * line on what it gives, and a foot with one action. Connect makes a six-digit
 * code and shows it in the card; the card then asks the server every three
 * seconds whether the bot has seen it, and folds into "Connected" when it has.
 *
 * `linked` and `configured` come from `GET /api/channels`; `onChanged` asks the
 * screen to read them again.
 */
export function TelegramCard({
  i,
  configured,
  linked,
  onChanged,
}: {
  i: number;
  configured: boolean;
  linked: boolean;
  onChanged: () => Promise<unknown> | void;
}) {
  const [confirm, setConfirm] = useState(false);
  const { code, setCode, busy, left, expired, showing, makeCode, unlink } =
    useTelegramLink({ linked, onChanged });
  const disconnect = async () => {
    if (await unlink()) setConfirm(false);
  };

  const state = linked ? "connected" : configured ? "none" : "off";
  return (
    <>
      <GlassCard
        className="cn-c nx-swap"
        pad={18}
        radius={20}
        data-cn-card="telegram"
        data-state={state}
        style={{ animationDelay: `${Math.min(i, 12) * 30}ms` }}
      >
        <div className="cn-c-head">
          <BrandIcon id="telegram" size={40} />
          <span className="cn-card-col">
            <span className="cn-card-row">
              <span className="cn-c-name">Telegram</span>
            </span>
            <span className="cn-card-row-2">
              {linked ? (
                <span
                  className="cn-pill nx-swap"
                  data-cn-pill="connected"
                  key="connected"
                >
                  <FiCheckCircle size={12} aria-hidden />
                  Connected
                </span>
              ) : (
                <span
                  className="cn-c-kind"
                  data-cn-tg-kind={configured ? "chat" : "off"}
                >
                  {configured ? "Mail & chat" : "Not available yet"}
                </span>
              )}
            </span>
          </span>
        </div>
        <p className="cn-c-gives">{TELEGRAM_BLURB}</p>

        {showing && code ? (
          <div className="cn-key-col" data-cn-tg-panel="">
            {expired ? (
              <>
                <span className="cn-meta" data-cn-tg-expired="">
                  Code expired
                </span>
                <div className="cn-key-row">
                  <button
                    type="button"
                    className="nx-btn nx-btn-secondary nx-btn-sm"
                    data-cn-tg-new=""
                    disabled={busy === "code"}
                    onClick={() => void makeCode()}
                  >
                    New code
                  </button>
                </div>
              </>
            ) : (
              <>
                <div className="cn-code-box">
                  <pre
                    className="cn-code"
                    data-cn-tg-code=""
                    style={{
                      fontSize: 13,
                      fontWeight: 600,
                      letterSpacing: "0.14em",
                    }}
                  >
                    {formatCode(code.code)}
                  </pre>
                  <button
                    type="button"
                    className="nx-btn nx-btn-secondary nx-btn-sm cn-code-copy"
                    data-cn-tg-copy=""
                    onClick={() => void copyCode(code.code)}
                  >
                    <FiCopy size={13} aria-hidden />
                    Copy
                  </button>
                </div>
                {code.deepLink ? (
                  <div className="cn-key-row">
                    <a
                      className="nx-btn nx-btn-primary nx-btn-sm"
                      data-cn-tg-open=""
                      href={code.deepLink}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      <FiExternalLink size={13} aria-hidden />
                      Open Telegram
                    </a>
                  </div>
                ) : null}
                <span className="cn-meta" data-cn-tg-send="">
                  {sendLine(code.deepLink)}
                </span>
                <span className="cn-meta" data-cn-tg-left="">
                  Expires in {clock(left)}
                </span>
              </>
            )}
          </div>
        ) : null}

        <div className="cn-c-foot">
          <span className="cn-setup-el-2" />
          {linked ? (
            <button
              type="button"
              className="nx-btn nx-btn-secondary nx-btn-sm cn-card-btn"
              data-cn-tg-disconnect=""
              onClick={() => setConfirm(true)}
            >
              Disconnect
            </button>
          ) : !configured ? null : showing ? (
            <button
              type="button"
              className="nx-btn nx-btn-text nx-btn-sm cn-card-btn"
              data-cn-tg-cancel=""
              onClick={() => setCode(null)}
            >
              Cancel
            </button>
          ) : (
            <button
              type="button"
              className="nx-btn nx-btn-secondary nx-btn-sm cn-card-btn-2"
              data-cn-connect="telegram"
              disabled={busy === "code"}
              onClick={() => void makeCode()}
            >
              <FiPlus size={13} aria-hidden />
              {busy === "code" ? "Connecting" : "Connect"}
            </button>
          )}
        </div>
      </GlassCard>
      <Sheet
        open={confirm}
        onClose={() => setConfirm(false)}
        title="Disconnect Telegram?"
        scrimClassName="nx-scrim cn-sheet-grid"
        className="nx-sheet cn-sheet-col"
        style={{ width: 400 }}
      >
        <div className="cn-confirm-col">
          <span className="cn-sheet-title">Disconnect Telegram?</span>
          <span className="cn-confirm-text">
            Needt stops messaging you in Telegram and the bot stops reading your
            messages. You can connect again at any time.
          </span>
        </div>
        <div className="cn-consent-row-5">
          <button
            type="button"
            className="nx-btn nx-btn-text"
            autoFocus
            onClick={() => setConfirm(false)}
          >
            Cancel
          </button>
          <button
            type="button"
            className="nx-btn nx-btn-danger"
            data-cn-tg-confirm=""
            disabled={busy === "unlink"}
            onClick={() => void disconnect()}
          >
            Disconnect
          </button>
        </div>
      </Sheet>
    </>
  );
}
