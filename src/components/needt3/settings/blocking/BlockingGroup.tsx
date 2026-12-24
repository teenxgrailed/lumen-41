"use client";

import { Fragment } from "react";

import { useRouter } from "next/navigation";

import {
  PRESET_TITLE,
  draftOf,
  emptyDraft,
  profileSummary,
} from "@/lib/needt3/blocking";

import { useNeedt3Ui } from "@/store/needt3-ui";

import { Button } from "../../ds";
import { openPaywall } from "../../paywall";
import { ProPill, SGroup, SRow, V3Switch } from "../kit";
import { BlockingEditor } from "./BlockingEditor";
import { BLOCKING_COPY, useBlockingPanel } from "./useBlockingPanel";

/** Settings → Focus → Blocking (desktop). Nothing while the flag is off. */
export function BlockingGroup() {
  const panel = useBlockingPanel();
  const router = useRouter();
  const closeSettings = useNeedt3Ui((s) => s.closeSettings);
  if (panel.access === "off") return null;
  if (panel.access === "upgrade") {
    return (
      <SGroup title={BLOCKING_COPY.title}>
        <SRow
          title="Focus blocking"
          desc={BLOCKING_COPY.upgrade}
          onClick={() => openPaywall("Focus blocking")}
        >
          <ProPill locked feature="Focus blocking" />
        </SRow>
      </SGroup>
    );
  }
  const { profiles } = panel;
  return (
    <SGroup title={BLOCKING_COPY.title} hint={BLOCKING_COPY.hint}>
      {panel.failed ? (
        <SRow title="Could not load your profiles">
          <Button onClick={panel.retry}>Try again</Button>
        </SRow>
      ) : !profiles ? (
        <SRow title="Loading…" />
      ) : (
        <>
          {profiles.length === 0 ? (
            <SRow title={BLOCKING_COPY.empty} desc={BLOCKING_COPY.emptyDesc} />
          ) : null}
          {profiles.map((p) => (
            <Fragment key={p.id}>
              <SRow
                title={p.name}
                desc={profileSummary(p)}
                expanded={panel.open === p.id}
                onClick={() => panel.toggleOpen(p.id)}
              >
                <V3Switch
                  label={`Use ${p.name}`}
                  checked={p.enabled}
                  onChange={(on) => panel.setEnabled(p.id, on)}
                />
              </SRow>
              {panel.open === p.id ? (
                <BlockingEditor
                  initial={draftOf(p)}
                  isNew={false}
                  busy={panel.busy}
                  onSave={(draft) => panel.save(p.id, draft)}
                  onCancel={panel.close}
                  onRemove={() => panel.remove(p)}
                />
              ) : null}
            </Fragment>
          ))}
          {panel.preset && !panel.full ? (
            <SRow title={PRESET_TITLE}>
              <Button
                onClick={panel.addPreset}
                disabled={panel.busy}
                aria-label={`Add: ${PRESET_TITLE}`}
              >
                Add
              </Button>
            </SRow>
          ) : null}
          {panel.full ? (
            <SRow title="20 profiles is the most. Delete one to add another." />
          ) : (
            <SRow
              title="New profile"
              expanded={panel.open === "new"}
              onClick={() => panel.toggleOpen("new")}
            />
          )}
          {panel.open === "new" && !panel.full ? (
            <BlockingEditor
              initial={emptyDraft()}
              isNew
              busy={panel.busy}
              onSave={(draft) => panel.save(undefined, draft)}
              onCancel={panel.close}
            />
          ) : null}
        </>
      )}
      <SRow
        title={BLOCKING_COPY.connect}
        desc={BLOCKING_COPY.connectDesc}
        onClick={() => {
          closeSettings();
          router.push("/connections");
        }}
      />
    </SGroup>
  );
}
