"use client";

import { Fragment } from "react";

import {
  PRESET_TITLE,
  draftOf,
  emptyDraft,
  profileSummary,
} from "@/lib/needt3/blocking";

import { Button } from "../../ds";
import { BlockingEditor } from "../../settings/blocking/BlockingEditor";
import {
  BLOCKING_COPY,
  useBlockingPanel,
} from "../../settings/blocking/useBlockingPanel";
import { PsGroup, PsProTag, PsRow, usePs } from "./parts";

/** Settings → Focus → Blocking on the phone. Nothing while the flag is off. */
export function PhoneBlockingGroup() {
  const panel = useBlockingPanel();
  const { upgrade, leave } = usePs();
  if (panel.access === "off") return null;
  if (panel.access === "upgrade") {
    return (
      <PsGroup title={BLOCKING_COPY.title}>
        <PsRow
          title="Focus blocking"
          desc={BLOCKING_COPY.upgrade}
          value={<PsProTag locked />}
          onOpen={() => upgrade("Focus blocking")}
        />
      </PsGroup>
    );
  }
  const { profiles } = panel;
  return (
    <PsGroup title={BLOCKING_COPY.title} hint={BLOCKING_COPY.hint}>
      {panel.failed ? (
        <PsRow
          title="Could not load your profiles"
          control={<Button onClick={panel.retry}>Try again</Button>}
        />
      ) : !profiles ? (
        <PsRow title="Loading…" />
      ) : (
        <>
          {profiles.length === 0 ? (
            <PsRow title={BLOCKING_COPY.empty} desc={BLOCKING_COPY.emptyDesc} />
          ) : null}
          {profiles.map((p) => (
            <Fragment key={p.id}>
              <PsRow
                title={p.name}
                desc={profileSummary(p)}
                value={p.enabled ? "On" : "Off"}
                expanded={panel.open === p.id}
                onOpen={() => panel.toggleOpen(p.id)}
              />
              {panel.open === p.id ? (
                <BlockingEditor
                  initial={draftOf(p)}
                  isNew={false}
                  busy={panel.busy}
                  phone
                  onSave={(draft) => panel.save(p.id, draft)}
                  onCancel={panel.close}
                  onRemove={() => panel.remove(p)}
                />
              ) : null}
            </Fragment>
          ))}
          {panel.preset && !panel.full ? (
            <PsRow
              title={PRESET_TITLE}
              control={
                <Button
                  onClick={panel.addPreset}
                  disabled={panel.busy}
                  aria-label={`Add: ${PRESET_TITLE}`}
                >
                  Add
                </Button>
              }
            />
          ) : null}
          {panel.full ? (
            <PsRow title="20 profiles is the most. Delete one to add another." />
          ) : (
            <PsRow
              title="New profile"
              expanded={panel.open === "new"}
              onOpen={() => panel.toggleOpen("new")}
            />
          )}
          {panel.open === "new" && !panel.full ? (
            <BlockingEditor
              initial={emptyDraft()}
              isNew
              phone
              busy={panel.busy}
              onSave={(draft) => panel.save(undefined, draft)}
              onCancel={panel.close}
            />
          ) : null}
        </>
      )}
      <PsRow
        title={BLOCKING_COPY.connect}
        desc={BLOCKING_COPY.connectDesc}
        out
        onOpen={() => leave("/connections")}
      />
    </PsGroup>
  );
}
