"use client";

import { type FormEvent, useState } from "react";

import { FiAlertCircle } from "react-icons/fi";

import { Switch } from "../ds/Switch";
import { type ImapSettings, imapGuess } from "./imap";
import { strings } from "./strings";

/** Tells 1Password, LastPass, Bitwarden and Chrome to stay out of the fields. */
const NO_MANAGER = {
  "data-1p-ignore": "true",
  "data-lpignore": "true",
  "data-bwignore": "true",
  "data-form-type": "other",
} as const;

const TLS_PORT = "993";
const STARTTLS_PORT = "143";

/** The server's sentence, or ours for the answers that need one. */
function explain(status: number, data: unknown) {
  const body = data as {
    error?: unknown;
    entitlement?: { limit?: number | null };
  } | null;
  if (body?.entitlement) {
    return body.entitlement.limit
      ? strings.imapLimit(body.entitlement.limit)
      : strings.imapPro;
  }
  const error = typeof body?.error === "string" ? body.error : "";
  if (error === "Could not connect to this IMAP account.")
    return strings.imapRefused;
  return status === 0 || !error ? strings.imapFailed : error;
}

/**
 * A mailbox of one's own (IMAP), in the connect dialog's shell, on the same
 * form geometry as the Apple / iCloud login. With `address` it repairs that
 * mailbox: the settings come back filled in and only the password is asked.
 */
export function ImapForm({
  address: fixed,
  settings,
  onSuccess,
  onCancel,
}: {
  address?: string | null;
  settings?: ImapSettings | null;
  onSuccess: () => void;
  onCancel: () => void;
}) {
  const guess = fixed ? imapGuess(fixed) : null;
  const [address, setAddress] = useState(fixed ?? "");
  // Null until typed in: then it follows the address.
  const [host, setHost] = useState<string | null>(settings?.host ?? null);
  const [username, setUsername] = useState<string | null>(
    settings?.username ?? null
  );
  const [port, setPort] = useState(String(settings?.port ?? TLS_PORT));
  const [secure, setSecure] = useState(settings?.secure ?? true);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const filled = imapGuess(address);
  const hostValue = host ?? guess?.host ?? filled.host;
  const userValue = username ?? guess?.username ?? filled.username;

  const edit = (set: (v: string) => void) => (v: string) => {
    set(v);
    setError(null);
  };
  const editPort = (v: string) => {
    edit(setPort)(v);
    if (v === TLS_PORT) setSecure(true);
    if (v === STARTTLS_PORT) setSecure(false);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const number = Number(port);
    if (
      !address.trim() ||
      !hostValue.trim() ||
      !userValue.trim() ||
      !password ||
      !Number.isInteger(number) ||
      number < 1 ||
      number > 65535
    )
      return setError(strings.imapMissing);
    setBusy(true);
    try {
      const res = await fetch("/api/mail/accounts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          // The stored address, so a repair updates that mailbox.
          address: fixed ?? address.trim(),
          host: hostValue.trim(),
          port: number,
          secure,
          username: userValue.trim(),
          password,
        }),
      });
      if (res.ok) return onSuccess();
      setError(explain(res.status, await res.json().catch(() => null)));
    } catch {
      setError(explain(0, null));
    } finally {
      setBusy(false);
    }
  };

  const row = (
    id: string,
    label: string,
    input: React.InputHTMLAttributes<HTMLInputElement>
  ) => (
    <div className="nt-row">
      <label className="nt-row-label" htmlFor={id}>
        {label}
      </label>
      <div className="nt-row-control">
        <input
          id={id}
          className="nt-input"
          autoCapitalize="off"
          spellCheck={false}
          {...input}
          {...NO_MANAGER}
        />
      </div>
    </div>
  );

  return (
    <form
      className="cn-caldav"
      onSubmit={(e) => void submit(e)}
      noValidate
      data-cn-imap=""
    >
      <span className="cn-meta">{strings.imapLead}</span>
      <div className="nt-form">
        {row("cn-imap-address", strings.imapAddress, {
          name: "email",
          type: "email",
          autoComplete: "off",
          placeholder: "you@example.com",
          value: address,
          readOnly: !!fixed,
          onChange: (e) => edit(setAddress)(e.target.value),
        })}
        {row("cn-imap-host", strings.imapServer, {
          name: "imap-host",
          autoComplete: "off",
          placeholder: filled.hostHint,
          value: hostValue,
          onChange: (e) => edit(setHost)(e.target.value),
        })}
        <div className="nt-row">
          <label className="nt-row-label" htmlFor="cn-imap-port">
            {strings.imapPort}
          </label>
          <div className="nt-row-control">
            <input
              id="cn-imap-port"
              className="nt-input cn-imap-port"
              name="imap-port"
              inputMode="numeric"
              autoComplete="off"
              value={port}
              onChange={(e) => editPort(e.target.value)}
              {...NO_MANAGER}
            />
            <span className="cn-imap-tls">{strings.imapTls}</span>
            <Switch
              size="sm"
              aria-label={strings.imapTls}
              checked={secure}
              onChange={(next) => {
                setSecure(next);
                setError(null);
              }}
            />
          </div>
        </div>
        {row("cn-imap-user", strings.imapUser, {
          name: "username",
          autoComplete: "off",
          value: userValue,
          onChange: (e) => edit(setUsername)(e.target.value),
        })}
        {row("cn-imap-password", strings.imapPassword, {
          name: "app-password",
          type: "password",
          autoComplete: "new-password",
          autoFocus: !!fixed,
          value: password,
          onChange: (e) => edit(setPassword)(e.target.value),
        })}
      </div>
      {error ? (
        <span
          className="cn-caldav-note is-bad"
          role="alert"
          data-cn-imap-note=""
        >
          <FiAlertCircle size={14} aria-hidden />
          {error}
        </span>
      ) : null}
      <div className="cn-caldav-foot">
        <span className="cn-caldav-foot-gap" />
        <button
          type="button"
          className="nx-btn nx-btn-text"
          disabled={busy}
          onClick={onCancel}
        >
          {strings.caldavCancel}
        </button>
        <button
          type="submit"
          className="nx-btn nx-btn-primary"
          data-cn-imap-connect=""
          disabled={busy}
        >
          {busy ? strings.caldavConnecting : strings.caldavConnect}
        </button>
      </div>
    </form>
  );
}
