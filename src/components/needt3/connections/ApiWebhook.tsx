"use client";

import { type FormEvent, useEffect, useState } from "react";

import { FiAlertCircle } from "react-icons/fi";

import { notify } from "@/lib/notifications";

import { strings } from "./strings";

/** The webhook half of `GET` / `PATCH /api/connector-settings`. */
interface Webhook {
  webhookUrl: string | null;
  webhookSchedule: boolean;
  webhookTaskComplete: boolean;
}

const URL_ = "/api/connector-settings";

/** A full http(s) address with no sign-in in it; the server checks the rest. */
export function isWebhookAddress(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      (url.protocol === "https:" || url.protocol === "http:") &&
      !url.username &&
      !url.password
    );
  } catch {
    return false;
  }
}

/** Which events the saved address gets; a first save turns both on. */
function events(saved: Webhook) {
  const { webhookSchedule, webhookTaskComplete } = saved;
  return webhookSchedule || webhookTaskComplete
    ? { webhookSchedule, webhookTaskComplete }
    : { webhookSchedule: true, webhookTaskComplete: true };
}

/**
 * The address Needt posts to when a task is completed or the schedule changes:
 * one field with Save and Clear, on the "Needt API" sheet.
 */
export function ApiWebhook() {
  const [saved, setSaved] = useState<Webhook | null>(null);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let gone = false;
    const load = async () => {
      try {
        const res = await fetch(URL_);
        if (!res.ok) throw new Error(String(res.status));
        const body = (await res.json()) as Webhook;
        if (gone) return;
        setSaved(body);
        setDraft(body.webhookUrl ?? "");
      } catch {
        if (!gone) setError(strings.webhookLoadFailed);
      }
    };
    void load();
    return () => {
      gone = true;
    };
  }, []);

  /** Writes the address ("" clears it), keeping which events are on. */
  const write = async (webhookUrl: string) => {
    // All three go every time: the route reads a missing flag as off.
    if (!saved || busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(URL_, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ webhookUrl, ...events(saved) }),
      });
      const body = (await res.json().catch(() => null)) as
        | (Webhook & { error?: string })
        | null;
      if (!res.ok || !body) {
        // A refusal says why; anything else gets the plain line.
        setError(
          (res.status === 400 || res.status === 403) && body?.error
            ? body.error
            : strings.webhookSaveFailed
        );
        return;
      }
      setSaved(body);
      setDraft(body.webhookUrl ?? "");
      notify.success(
        body.webhookUrl ? strings.webhookSaved : strings.webhookCleared
      );
    } catch {
      setError(strings.webhookSaveFailed);
    } finally {
      setBusy(false);
    }
  };

  const address = draft.trim();
  const unchanged = address === (saved?.webhookUrl ?? "");
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!address || unchanged) return;
    if (!isWebhookAddress(address)) return setError(strings.webhookBad);
    void write(address);
  };

  return (
    <form
      className="cn-key-col cn-webhook"
      onSubmit={submit}
      noValidate
      data-cn-webhook=""
    >
      <div className="nt-form">
        <div className="nt-row">
          <label className="nt-row-label" htmlFor="cn-webhook-url">
            {strings.webhookLabel}
          </label>
          <div className="nt-row-control">
            <input
              id="cn-webhook-url"
              className="nt-input"
              name="webhook-url"
              type="url"
              inputMode="url"
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              maxLength={2000}
              placeholder="https://example.com/needt-hook"
              value={draft}
              disabled={!saved}
              aria-invalid={error ? true : undefined}
              aria-describedby="cn-webhook-note"
              onChange={(e) => {
                setDraft(e.target.value);
                setError(null);
              }}
            />
          </div>
        </div>
      </div>
      {error ? (
        <span className="cn-caldav-note is-bad" role="alert">
          <FiAlertCircle size={14} aria-hidden />
          {error}
        </span>
      ) : null}
      <span className="cn-meta" id="cn-webhook-note">
        {strings.webhookNote(events(saved ?? EMPTY))}
      </span>
      <div className="cn-key-row">
        <button
          type="submit"
          className="nx-btn nx-btn-secondary nx-btn-sm"
          data-cn-webhook-save=""
          disabled={!saved || busy || !address || unchanged}
        >
          {strings.webhookSave}
        </button>
        {saved?.webhookUrl ? (
          <button
            type="button"
            className="nx-btn nx-btn-secondary nx-btn-sm"
            data-cn-webhook-clear=""
            disabled={busy}
            onClick={() => void write("")}
          >
            {strings.webhookClear}
          </button>
        ) : null}
      </div>
    </form>
  );
}

const EMPTY: Webhook = {
  webhookUrl: null,
  webhookSchedule: false,
  webhookTaskComplete: false,
};
