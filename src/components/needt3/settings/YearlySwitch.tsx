"use client";

import { useYearlySwitch } from "@/lib/needt3/hooks/yearly-switch";

import { SBtn } from "./kit";

/** Monthly Pro to yearly, inside the desktop plan card. */
export function YearlySwitch() {
  const s = useYearlySwitch();
  const { view, copy } = s;
  if (!view) return null;
  const note =
    view === "waiting" ||
    view === "done" ||
    view === "past_due" ||
    view === "cancelled" ||
    view === "ended"
      ? copy[view]
      : null;
  return (
    <span
      className="settings-stack-6"
      data-yearly-switch={view}
      style={{ gap: 8 }}
    >
      {note ? (
        <span className="base-meta" role="status">
          {note}
        </span>
      ) : null}
      {view === "offer" ? (
        <>
          <span className="base-meta">{copy.offer}</span>
          <span className="settings-grid-3 is-one">
            <SBtn onClick={s.ask}>Switch to yearly</SBtn>
          </span>
        </>
      ) : null}
      {view === "confirm" || view === "opening" ? (
        <>
          {copy.confirm.map(([title, text]) => (
            <span key={title} className="base-meta">
              <b className="settings-b">{title}.</b> {text}
            </span>
          ))}
          {s.error ? (
            <span
              className="base-meta"
              role="alert"
              style={{ color: "var(--destructive)" }}
            >
              {s.error}
            </span>
          ) : null}
          <span className="settings-grid-3">
            <SBtn disabled={view === "opening"} onClick={s.go}>
              {view === "opening" ? "Opening Creem…" : "Continue to Creem"}
            </SBtn>
            <SBtn disabled={view === "opening"} onClick={s.cancel}>
              Not now
            </SBtn>
          </span>
        </>
      ) : null}
      {view === "waiting" ? (
        <span className="settings-grid-3">
          <SBtn onClick={s.check}>Check again</SBtn>
          <SBtn onClick={s.dismiss}>I did not switch</SBtn>
        </span>
      ) : null}
    </span>
  );
}
