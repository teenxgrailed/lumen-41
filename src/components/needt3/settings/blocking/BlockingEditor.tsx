"use client";

import { type ClipboardEvent, type KeyboardEvent, useState } from "react";

import { BLOCKING_LIST_MAX } from "@/lib/blocking-site";
import {
  type BlockingDraft,
  type ListKind,
  entryError,
  parseEntries,
  whenText,
} from "@/lib/needt3/blocking";
import { useCalendars } from "@/lib/needt3/hooks/events";
import { useProjects } from "@/lib/needt3/hooks/projects";

import { Button, Chip, Field, Segmented, Switch } from "../../ds";
import { PsSwitch } from "../../phone/settings/parts";

/* The profile form, one for both faces of Settings. Typed text that was not
   entered yet is part of what Save reads, so nothing typed is dropped. */

const KINDS: readonly ListKind[] = ["sites", "eventKeywords", "apps"];
const EMPTY_TEXT: Record<ListKind, string> = {
  sites: "",
  eventKeywords: "",
  apps: "",
};

/** The draft with the typed lines added, and what was wrong with them. */
function commit(
  draft: BlockingDraft,
  text: Record<ListKind, string>,
  kinds: readonly ListKind[]
) {
  const next = { ...draft };
  const left = { ...text };
  const errors: Partial<Record<ListKind, string>> = {};
  for (const kind of kinds) {
    const { values, bad } = parseEntries(kind, text[kind]);
    const merged = [...new Set([...draft[kind], ...values])];
    if (merged.length > BLOCKING_LIST_MAX) {
      errors[kind] = `At most ${BLOCKING_LIST_MAX} entries.`;
      continue;
    }
    next[kind] = merged;
    // What did not parse stays in the box, to be fixed there.
    left[kind] = bad.join(kind === "eventKeywords" ? ", " : " ");
    if (bad.length) errors[kind] = entryError(kind, bad);
  }
  return { next, left, errors };
}

interface Option {
  id: string;
  name: string;
}

/** Calendars or projects as chips to press. An id that no longer exists can be taken off. */
function PickGroup({
  label,
  ids,
  options,
  failed,
  gone,
  onChange,
}: {
  label: string;
  ids: string[];
  options: Option[] | undefined;
  failed: boolean;
  gone: string;
  onChange: (ids: string[]) => void;
}) {
  const known = new Set(options?.map((o) => o.id));
  const lost = options ? ids.filter((id) => !known.has(id)) : [];
  const toggle = (id: string) =>
    onChange(ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]);
  return (
    <div className="bl-block" role="group" aria-label={label}>
      <span className="bl-label">{label}</span>
      {failed && !options ? (
        <p className="bl-note">Could not load this list.</p>
      ) : !options ? (
        <p className="bl-note">Loading…</p>
      ) : options.length === 0 && lost.length === 0 ? (
        <p className="bl-note">None yet.</p>
      ) : (
        <div className="bl-tags">
          {options.map((o) => (
            <Chip
              key={o.id}
              on={ids.includes(o.id)}
              onClick={() => toggle(o.id)}
            >
              {o.name}
            </Chip>
          ))}
          {lost.map((id) => (
            <Chip
              key={id}
              variant="wash"
              onRemove={() => toggle(id)}
              removeLabel={gone}
            >
              {gone}
            </Chip>
          ))}
        </div>
      )}
    </div>
  );
}

/** A switch line, with the switch each face's own settings rows use. */
function ToggleLine({
  label,
  checked,
  phone,
  onChange,
}: {
  label: string;
  checked: boolean;
  phone?: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <div className="bl-line">
      <span>{label}</span>
      {phone ? (
        <PsSwitch on={checked} label={label} onChange={onChange} />
      ) : (
        <Switch
          size="sm"
          checked={checked}
          aria-label={label}
          onChange={onChange}
        />
      )}
    </div>
  );
}

export function BlockingEditor({
  initial,
  isNew,
  busy,
  phone,
  onSave,
  onCancel,
  onRemove,
}: {
  initial: BlockingDraft;
  isNew: boolean;
  busy: boolean;
  /** The phone's row has no switch of its own, so the form carries it. */
  phone?: boolean;
  onSave: (draft: BlockingDraft) => void;
  onCancel: () => void;
  onRemove?: () => void;
}) {
  const calendars = useCalendars();
  const projects = useProjects();
  const [draft, setDraft] = useState(initial);
  const [text, setText] = useState(EMPTY_TEXT);
  const [errors, setErrors] = useState<Partial<Record<ListKind, string>>>({});
  const [nameError, setNameError] = useState("");

  const patch = (p: Partial<BlockingDraft>) =>
    setDraft((d) => ({ ...d, ...p }));

  const enter = (kind: ListKind, value = text[kind]) => {
    const r = commit(draft, { ...text, [kind]: value }, [kind]);
    setDraft(r.next);
    setText(r.left);
    setErrors((e) => ({ ...e, [kind]: r.errors[kind] }));
  };

  const save = () => {
    const r = commit(draft, text, KINDS);
    setDraft(r.next);
    setText(r.left);
    setErrors(r.errors);
    const name = r.next.name.trim();
    setNameError(name ? "" : "Give it a name.");
    if (!name || Object.keys(r.errors).length) return;
    onSave({ ...r.next, name });
  };

  const list = (
    kind: ListKind,
    label: string,
    placeholder: string,
    hint?: string
  ) => (
    <div className="bl-block">
      <Field
        label={label}
        placeholder={placeholder}
        value={text[kind]}
        error={errors[kind]}
        hint={hint}
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        enterKeyHint="enter"
        onChange={(e) => {
          const { value } = e.target;
          setText((t) => ({ ...t, [kind]: value }));
          setErrors((x) => ({ ...x, [kind]: undefined }));
        }}
        onKeyDown={(e: KeyboardEvent<HTMLInputElement>) => {
          if (e.key !== "Enter" && e.key !== ",") return;
          if (e.nativeEvent.isComposing) return;
          e.preventDefault();
          enter(kind);
        }}
        onPaste={(e: ClipboardEvent<HTMLInputElement>) => {
          // A one-line box joins pasted lines into one word; read them here.
          const pasted = e.clipboardData.getData("text");
          if (!pasted.includes("\n")) return;
          e.preventDefault();
          enter(kind, `${text[kind]}\n${pasted}`);
        }}
        onBlur={() => text[kind].trim() && enter(kind)}
      />
      {draft[kind].length ? (
        <div className="bl-tags">
          {draft[kind].map((value) => (
            <Chip
              key={value}
              variant="wash"
              removeLabel={`Remove ${value}`}
              onRemove={() =>
                patch({ [kind]: draft[kind].filter((v) => v !== value) })
              }
            >
              {value}
            </Chip>
          ))}
        </div>
      ) : null}
    </div>
  );

  const allow = draft.mode === "ALLOWLIST";
  const warning = !whenText(draft)
    ? "Nothing starts this profile yet. Choose when it applies."
    : draft.sites.length === 0
      ? allow
        ? "With no sites, every site except Needt is blocked."
        : "Add a site, or it blocks nothing."
      : "";

  return (
    <form
      className="bl-editor"
      aria-label={isNew ? "New profile" : `Edit ${initial.name}`}
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      {phone ? (
        <ToggleLine
          label="Turned on"
          checked={draft.enabled}
          phone
          onChange={(enabled) => patch({ enabled })}
        />
      ) : null}
      <Field
        label="Name"
        placeholder="Deep work"
        maxLength={80}
        value={draft.name}
        error={nameError || undefined}
        onChange={(e) => {
          setNameError("");
          patch({ name: e.target.value });
        }}
      />
      <Segmented
        aria-label="What the list does"
        value={draft.mode}
        onChange={(mode) => patch({ mode: mode as BlockingDraft["mode"] })}
        items={[
          { value: "BLOCKLIST", label: "Block these" },
          { value: "ALLOWLIST", label: "Allow only these" },
        ]}
      />
      {list("sites", "Sites", "youtube.com, then Enter")}

      <span className="bl-head">When it applies</span>
      <ToggleLine
        label="During a focus session"
        checked={draft.onFocusSession}
        phone={phone}
        onChange={(onFocusSession) => patch({ onFocusSession })}
      />
      {list(
        "eventKeywords",
        "During events titled with",
        "deep work, then Enter"
      )}
      <PickGroup
        label="During any event on"
        ids={draft.calendarFeedIds}
        options={calendars.data}
        failed={calendars.isError}
        gone="Removed calendar"
        onChange={(calendarFeedIds) => patch({ calendarFeedIds })}
      />
      <PickGroup
        label="During scheduled tasks in"
        ids={draft.projectIds}
        options={projects.data}
        failed={projects.isError}
        gone="Removed project"
        onChange={(projectIds) => patch({ projectIds })}
      />

      <span className="bl-head">Apps</span>
      {list(
        "apps",
        "Mac bundle ids",
        "com.tinyspeck.slackmacgap",
        "Saved with the profile. Nothing blocks apps yet."
      )}

      {warning ? <p className="bl-note">{warning}</p> : null}
      <div className="bl-actions">
        {onRemove ? (
          <Button variant="text" danger onClick={onRemove} disabled={busy}>
            Delete
          </Button>
        ) : null}
        <span className="bl-gap" />
        <Button variant="text" onClick={onCancel}>
          Cancel
        </Button>
        <Button variant="primary" type="submit" busy={busy}>
          {isNew ? "Create" : "Save"}
        </Button>
      </div>
    </form>
  );
}
