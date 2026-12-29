"use client";

import { type KeyboardEvent, useId, useState } from "react";

import { ArrowLeft, Check, Pencil, Plus, X } from "lucide-react";

import { MARK_COLORS } from "@/components/pages/marks";

import {
  TABLE_MAX_OPTIONS,
  TABLE_MAX_OPTION_LENGTH,
  type TableColumnSpec,
  matchOption,
} from "@/lib/pages/table-columns";

/**
 * The labels of a select column: choose one, create one, rename or recolour
 * one, or clear the cell. Arrows move, Enter takes.
 */
export function SelectPicker({
  spec,
  value,
  onChoose,
  onUpdate,
}: {
  spec: TableColumnSpec;
  value: string;
  onChoose: (label: string) => void;
  onUpdate: (label: string, next: { label: string; color: string }) => boolean;
}) {
  const listId = useId();
  const [query, setQuery] = useState("");
  // Starts on the cell's own label.
  const [active, setActive] = useState(() => {
    const own = matchOption(spec, value);
    return own ? spec.options.indexOf(own) : 0;
  });
  const [editing, setEditing] = useState<{
    old: string;
    label: string;
    color: string;
  } | null>(null);
  const [error, setError] = useState("");

  const current = matchOption(spec, value);
  const needle = query.trim().toLowerCase();
  const shown = spec.options.filter((option) =>
    option.label.toLowerCase().includes(needle)
  );
  const canCreate =
    !!needle &&
    !matchOption(spec, query) &&
    spec.options.length < TABLE_MAX_OPTIONS;
  const entries = [
    ...shown.map((option) => ({ label: option.label, option })),
    ...(canCreate ? [{ label: query.trim(), option: null }] : []),
  ];
  const highlighted = Math.min(active, entries.length - 1);

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!entries.length) return;
      const by = event.key === "ArrowDown" ? 1 : -1;
      setActive((highlighted + by + entries.length) % entries.length);
    } else if (event.key === "Enter") {
      event.preventDefault();
      if (entries[highlighted]) onChoose(entries[highlighted].label);
    }
  };

  if (editing) {
    const save = () => {
      const done = onUpdate(editing.old, {
        label: editing.label,
        color: editing.color,
      });
      if (done) setEditing(null);
      else setError("That name is taken or empty.");
    };
    return (
      <form
        className="needt-table-picker"
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
      >
        <div className="needt-table-picker-head">
          <button
            type="button"
            className="needt-table-picker-icon"
            aria-label="Back to labels"
            onClick={() => setEditing(null)}
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
          <span>Edit label</span>
        </div>
        <input
          autoFocus
          className="needt-table-picker-input"
          aria-label="Label name"
          value={editing.label}
          maxLength={TABLE_MAX_OPTION_LENGTH}
          onChange={(event) => {
            setError("");
            setEditing({ ...editing, label: event.target.value });
          }}
        />
        <div
          className="needt-table-picker-colors"
          role="radiogroup"
          aria-label="Label colour"
        >
          {MARK_COLORS.map((color) => (
            <label key={color.id} title={color.name}>
              <input
                type="radio"
                name={`${listId}-color`}
                checked={editing.color === color.id}
                onChange={() => setEditing({ ...editing, color: color.id })}
                aria-label={color.name}
              />
              <span data-tag-color={color.id}>
                {editing.color === color.id && (
                  <Check className="h-3.5 w-3.5" />
                )}
              </span>
            </label>
          ))}
        </div>
        {error && (
          <p role="alert" className="needt-table-picker-note">
            {error}
          </p>
        )}
        <button type="submit" className="needt-table-picker-save">
          Save
        </button>
      </form>
    );
  }

  return (
    <div className="needt-table-picker">
      <input
        autoFocus
        className="needt-table-picker-input"
        role="combobox"
        aria-expanded="true"
        aria-controls={listId}
        aria-activedescendant={
          entries.length ? `${listId}-${highlighted}` : undefined
        }
        aria-label="Find or create a label"
        placeholder="Find or create a label"
        value={query}
        maxLength={TABLE_MAX_OPTION_LENGTH}
        onChange={(event) => {
          setQuery(event.target.value);
          setActive(0);
        }}
        onKeyDown={onKeyDown}
      />
      <ul
        id={listId}
        role="listbox"
        aria-label="Labels"
        className="needt-table-picker-list"
      >
        {entries.map((entry, index) => (
          <li key={entry.option ? entry.label : "create"} role="presentation">
            <button
              type="button"
              id={`${listId}-${index}`}
              role="option"
              aria-selected={!!entry.option && entry.option === current}
              data-active={index === highlighted ? "" : undefined}
              className="needt-table-picker-option"
              onClick={() => onChoose(entry.label)}
            >
              {entry.option ? (
                <span className="needt-tag" data-tag-color={entry.option.color}>
                  {entry.label}
                </span>
              ) : (
                <>
                  <Plus className="h-4 w-4" />
                  <span className="truncate">Create “{entry.label}”</span>
                </>
              )}
              {!!entry.option && entry.option === current && (
                <Check className="ml-auto h-4 w-4" />
              )}
            </button>
            {entry.option && (
              <button
                type="button"
                className="needt-table-picker-icon"
                aria-label={`Edit label ${entry.label}`}
                onClick={() => {
                  setError("");
                  setEditing({
                    old: entry.option.label,
                    label: entry.option.label,
                    color: entry.option.color,
                  });
                }}
              >
                <Pencil className="h-3.5 w-3.5" />
              </button>
            )}
          </li>
        ))}
      </ul>
      {!entries.length && (
        <p className="needt-table-picker-note">Type a name to create one.</p>
      )}
      {value && (
        <button
          type="button"
          className="needt-table-picker-option"
          onClick={() => onChoose("")}
        >
          <X className="h-4 w-4" />
          <span>Clear</span>
        </button>
      )}
    </div>
  );
}
