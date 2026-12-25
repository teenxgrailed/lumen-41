"use client";

import { useYearlySwitch } from "@/lib/needt3/hooks/yearly-switch";

import { PkButton } from "../kit";
import { PsRow } from "./parts";

/** Monthly Pro to yearly, as its own group on the phone's Plan page. */
export function YearlySwitchGroup() {
  const s = useYearlySwitch();
  const { view, copy } = s;
  if (!view) return null;

  /* The wrapper is the group itself, so the page's group spacing applies. */
  if (view === "confirm" || view === "opening") {
    return (
      <section className="ps-group" data-yearly-switch={view}>
        <span className="pk-label ps-group-label">Switch to yearly</span>
        <div className="ps-card">
          {copy.confirm.map(([title, text]) => (
            <PsRow key={title} title={title} desc={text} />
          ))}
        </div>
        {s.error ? (
          <p
            className="ps-hint"
            role="alert"
            style={{ color: "var(--destructive)" }}
          >
            {s.error}
          </p>
        ) : null}
        <PkButton
          kind="primary"
          block
          disabled={view === "opening"}
          onClick={s.go}
        >
          {view === "opening" ? "Opening Creem…" : "Continue to Creem"}
        </PkButton>
        <PkButton
          kind="quiet"
          block
          disabled={view === "opening"}
          onClick={s.cancel}
        >
          Not now
        </PkButton>
      </section>
    );
  }

  if (view === "offer") {
    return (
      <section className="ps-group" data-yearly-switch={view}>
        <div className="ps-card">
          <PsRow title="Switch to yearly" onOpen={s.ask} />
        </div>
        <p className="ps-hint">{copy.offer}</p>
      </section>
    );
  }

  return (
    <section className="ps-group" data-yearly-switch={view}>
      <p className="ps-hint" role="status">
        {copy[view]}
      </p>
      {view === "waiting" ? (
        <div className="ps-card">
          <PsRow title="Check again" chevron={false} onOpen={s.check} />
          <PsRow title="I did not switch" chevron={false} onOpen={s.dismiss} />
        </div>
      ) : null}
    </section>
  );
}
