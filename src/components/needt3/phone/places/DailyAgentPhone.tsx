"use client";

import { HEALTH_LABEL, copyPrompt } from "../../connections/DailyAgentCard";
import { useDailyAgent } from "../../connections/useDailyAgent";
import { PkButton, PkSection } from "../kit";
import { PplRow } from "./Parts";

/**
 * Phone Connections → AI tools: the daily agent as one row (openspec
 * add-schedule-agent). The yellow alert links here, so the phone shows the
 * health and its reason; setting up the AI's schedule happens in that AI,
 * so the row only sets the default time or copies the prompt.
 */
export function DailyAgentPhone() {
  const { state: s, hidden, busy, save } = useDailyAgent();
  if (hidden || !s) return null;
  const status = s.setUp ? s.health.status : "off";
  const meta = !s.setUp
    ? "Your own AI tidies Needt every day and leaves a report"
    : status === "green" || status === "off"
      ? HEALTH_LABEL[status]
      : s.health.reason;
  return (
    <PkSection title="Daily agent" className="ppl-sec">
      <span id="daily-agent" />
      <PplRow
        title={s.setUp ? HEALTH_LABEL[status] : "Not set up"}
        meta={meta}
        tone={
          status === "green"
            ? "on"
            : status === "yellow" || status === "red"
              ? "late"
              : null
        }
        action={
          s.setUp ? (
            <PkButton
              kind="chip"
              onClick={() => void copyPrompt(s.prompt)}
              data-ppl-da-copy=""
            >
              Copy prompt
            </PkButton>
          ) : (
            <PkButton
              kind="chip"
              disabled={busy}
              onClick={() => void save({ action: "setup", time: "07:00" })}
              data-ppl-da-setup=""
            >
              Set up
            </PkButton>
          )
        }
        data={{ "data-ppl-da": status }}
      />
    </PkSection>
  );
}
