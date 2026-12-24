"use client";

import { useYearlySwitch } from "@/lib/needt3/hooks/yearly-switch";

import { PkButton } from "../kit";
import { PsGroup, PsRow } from "./parts";

/** Monthly Pro to yearly, as its own group on the phone's Plan page. */
export function YearlySwitchGroup() {
  const s = useYearlySwitch();
  const { view, copy } = s;
  if (!view) return null;

  if (view === "confirm" || view === "opening") {
    return (
      <div data-yearly-switch={view}>
        <PsGroup title="Switch to yearly">
          {copy.confirm.map(([title, text]) => (
            <PsRow key={title} title={title} desc={text} />
          ))}
        </PsGroup>
        {s.error ? (
          <p className="ps-hint" role="alert">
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
      </div>
    );
  }

  if (view === "offer") {
    return (
      <div data-yearly-switch={view}>
        <PsGroup hint={copy.offer}>
          <PsRow title="Switch to yearly" onOpen={s.ask} />
        </PsGroup>
      </div>
    );
  }

  if (view === "waiting") {
    return (
      <div data-yearly-switch={view}>
        <PsGroup hint={<span role="status">{copy.waiting}</span>}>
          <PsRow title="Check again" chevron={false} onOpen={s.check} />
          <PsRow title="I did not switch" chevron={false} onOpen={s.dismiss} />
        </PsGroup>
      </div>
    );
  }

  return (
    <div data-yearly-switch={view}>
      <p className="ps-hint" role="status">
        {copy[view]}
      </p>
    </div>
  );
}
