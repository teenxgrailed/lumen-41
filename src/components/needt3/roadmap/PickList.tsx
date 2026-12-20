"use client";

import { useRef } from "react";

export interface PickOption<K extends string> {
  id: K;
  label: string;
}

/**
 * A small dropdown: a summary line that opens a list of buttons, and closes
 * on pick or Escape. (A native select is retired in the app's UI contract.)
 */
export function PickList<K extends string>({
  label,
  value,
  options,
  onPick,
  className,
  disabled,
  attr,
}: {
  /** Accessible name of the list. */
  label: string;
  value: K;
  options: readonly PickOption<K>[];
  onPick: (id: K) => void;
  className?: string;
  disabled?: boolean;
  /** A test or e2e hook on the root. */
  attr?: Record<`data-${string}`, string>;
}) {
  const ref = useRef<HTMLDetailsElement>(null);
  const current = options.find((o) => o.id === value);
  return (
    <details
      ref={ref}
      className={`rt-pick${className ? ` ${className}` : ""}`}
      aria-disabled={disabled || undefined}
      onKeyDown={(e) => {
        if (e.key === "Escape" && ref.current) ref.current.open = false;
      }}
      {...attr}
    >
      <summary
        className="rt-pick-summary"
        aria-label={`${label}: ${current?.label ?? ""}`}
        onClick={(e) => {
          if (disabled) e.preventDefault();
        }}
      >
        <span className="rt-pick-text">{current?.label ?? label}</span>
      </summary>
      <ul className="rt-pick-list" role="listbox" aria-label={label}>
        {options.map((o) => (
          <li key={o.id} role="presentation">
            <button
              type="button"
              role="option"
              aria-selected={o.id === value}
              className="rt-pick-item"
              onClick={() => {
                if (ref.current) ref.current.open = false;
                onPick(o.id);
              }}
            >
              {o.label}
            </button>
          </li>
        ))}
      </ul>
    </details>
  );
}
