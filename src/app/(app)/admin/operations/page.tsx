"use client";

import { useEffect, useState } from "react";

import { Activity, AlertTriangle, CheckCircle2, Clock3 } from "lucide-react";

import { AdminPage } from "@/components/admin/kit";
import { Button } from "@/components/ui/button";

interface OperationsSnapshot {
  queues: Array<{
    name: string;
    waiting: number;
    active: number;
    failed: number;
    oldestWaitingAgeMs: number;
  }>;
  cronStates: Array<{
    id: string;
    lastStartedAt: string | null;
    lastSucceededAt: string | null;
    lastError: string | null;
    neverRan: boolean;
    overdue: boolean;
  }>;
  lastSuccessfulBySource: Array<{
    id: string;
    source: string;
    finishedAt: string | null;
  }>;
  lastError: {
    errorCode: string | null;
    errorMessage: string | null;
  } | null;
  services?: ServiceReadiness[];
}

interface ServiceReadiness {
  service: string;
  configured: boolean;
  healthy?: boolean;
  detail?: string;
}

function serviceState(entry: ServiceReadiness) {
  if (!entry.configured)
    return { label: "Not configured", tone: "bg-amber-500" };
  if (entry.healthy === false) return { label: "Down", tone: "bg-red-500" };
  if (entry.healthy === true) return { label: "Alive", tone: "bg-emerald-500" };
  return { label: "Configured", tone: "bg-emerald-500" };
}

interface HostStatusSnapshot {
  disk: HostDisk | null;
  appDisk: HostDisk | null;
  memory: { totalGb: number; freeGb: number; usedPercent: number };
  loadavg: [number, number, number];
  buildSha: string;
  verdict: "ok" | "low" | "critical";
  checkedAt: string;
}

interface HostDisk {
  path: string;
  totalGb: number;
  freeGb: number;
  usedPercent: number;
}

const HOST_VERDICTS = {
  ok: { label: "OK, 10 GB or more free", tone: "bg-emerald-500" },
  low: { label: "Low, 5 to 10 GB free", tone: "bg-amber-500" },
  critical: { label: "Critical, under 5 GB free", tone: "bg-red-500" },
} as const;

function HostSection() {
  const [host, setHost] = useState<HostStatusSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const response = await fetch("/api/admin/ops/host", {
          cache: "no-store",
        });
        if (cancelled) return;
        if (!response.ok) {
          setError("Could not read host status.");
          return;
        }
        setHost((await response.json()) as HostStatusSnapshot);
        setError(null);
      } catch {
        if (!cancelled) setError("Could not read host status.");
      }
    };
    void load();
    const interval = window.setInterval(() => void load(), 60_000);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, []);

  const rows: Array<{ label: string; value: string }> = host
    ? [
        ...(host.disk ? [diskRow("Disk /", host.disk)] : []),
        ...(host.appDisk ? [diskRow("Disk /app", host.appDisk)] : []),
        {
          label: "Memory",
          value: `${host.memory.freeGb.toFixed(1)} GB free of ${host.memory.totalGb.toFixed(1)} GB, ${host.memory.usedPercent}% used`,
        },
        { label: "Load", value: host.loadavg.join(" / ") },
        { label: "Build", value: host.buildSha.slice(0, 7) },
      ]
    : [];
  const verdict = host ? HOST_VERDICTS[host.verdict] : null;

  return (
    <section className="admin-card p-4">
      <div className="flex items-center justify-between gap-4">
        <h2 className="text-[13px] font-medium">Host</h2>
        {verdict && (
          <span className="flex shrink-0 items-center gap-2 text-[12px] text-[var(--text-secondary)]">
            <span
              aria-hidden
              className={`h-1.5 w-1.5 rounded-full ${verdict.tone}`}
            />
            {verdict.label}
          </span>
        )}
      </div>
      {error && (
        <p className="mt-2 text-[12px] text-[var(--text-secondary)]">{error}</p>
      )}
      {host && (
        <ul className="mt-3 divide-y divide-[var(--border-subtle)]">
          {rows.map((row) => (
            <li
              key={row.label}
              className="flex items-start justify-between gap-4 py-2.5"
            >
              <span className="text-[13px]">{row.label}</span>
              <span className="text-right text-[12px] text-[var(--text-secondary)]">
                {row.value}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function diskRow(label: string, disk: HostDisk) {
  return {
    label,
    value: `${disk.freeGb.toFixed(1)} GB free of ${disk.totalGb.toFixed(1)} GB, ${disk.usedPercent}% used`,
  };
}

/** One test mail through the path a payment alert takes. */
function TestAlertSection() {
  const [to, setTo] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const response = await fetch("/api/admin/operations/test-alert", {
          cache: "no-store",
        });
        const body = (await response.json()) as { to?: string };
        if (!cancelled && body.to) setTo(body.to);
      } catch {
        // The row still works; the address is only not shown.
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  const send = async () => {
    setSending(true);
    setResult(null);
    try {
      const response = await fetch("/api/admin/operations/test-alert", {
        method: "POST",
      });
      const body = (await response.json().catch(() => null)) as {
        sent?: boolean;
        to?: string;
        messageId?: string;
        error?: string;
      } | null;
      if (body?.to) setTo(body.to);
      setResult(
        body?.sent
          ? `Handed to Resend. Message id ${body.messageId}. Check the inbox.`
          : (body?.error ?? `Failed (${response.status}).`)
      );
    } catch {
      setResult("No answer from the server. Check the inbox before retrying.");
    } finally {
      setSending(false);
    }
  };

  return (
    <section className="admin-card p-4">
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0">
          <h2 className="text-[13px] font-medium">Alert mail</h2>
          <p className="mt-0.5 break-words text-[12px] text-[var(--text-muted)]">
            Goes to {to ?? "…"}
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          className="shrink-0 text-[12px]"
          disabled={sending}
          onClick={() => void send()}
        >
          {sending ? "Sending…" : "Send a test alert"}
        </Button>
      </div>
      {result && (
        <p
          role="status"
          className="mt-2 break-words text-[12px] text-[var(--text-secondary)]"
        >
          {result}
        </p>
      )}
    </section>
  );
}

function ServicesSection({ services }: { services: ServiceReadiness[] }) {
  const [sentryResult, setSentryResult] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  const sendTestEvent = async () => {
    setSending(true);
    try {
      const response = await fetch("/api/admin/sentry-check", {
        method: "POST",
      });
      const body = (await response.json().catch(() => null)) as {
        delivered?: boolean;
        eventId?: string;
        reason?: string;
      } | null;
      if (body?.delivered) {
        setSentryResult(`Delivered. Event ${body.eventId ?? "unknown"}.`);
      } else {
        setSentryResult(body?.reason ?? `Not delivered (${response.status}).`);
      }
    } catch {
      setSentryResult("Could not reach the server.");
    } finally {
      setSending(false);
    }
  };

  return (
    <section className="admin-card p-4">
      <div className="flex items-center justify-between gap-4">
        <h2 className="text-[13px] font-medium">Services</h2>
        <Button
          variant="outline"
          size="sm"
          className="text-[12px]"
          disabled={sending}
          onClick={() => void sendTestEvent()}
        >
          {sending ? "Sending…" : "Send test event"}
        </Button>
      </div>
      {sentryResult && (
        <p className="mt-2 text-[12px] text-[var(--text-secondary)]">
          {sentryResult}
        </p>
      )}
      <ul className="mt-3 divide-y divide-[var(--border-subtle)]">
        {services.map((entry) => {
          const state = serviceState(entry);
          return (
            <li
              key={entry.service}
              className="flex items-start justify-between gap-4 py-2.5"
            >
              <div className="min-w-0">
                <p className="text-[13px]">{entry.service}</p>
                {entry.detail && (
                  <p className="mt-0.5 text-[12px] text-[var(--text-muted)]">
                    {entry.detail}
                  </p>
                )}
              </div>
              <span className="flex shrink-0 items-center gap-2 text-[12px] text-[var(--text-secondary)]">
                <span
                  aria-hidden
                  className={`h-1.5 w-1.5 rounded-full ${state.tone}`}
                />
                {state.label}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export default function OperationsPage() {
  const [snapshot, setSnapshot] = useState<OperationsSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    const response = await fetch("/api/admin/operations", {
      cache: "no-store",
    });
    if (!response.ok) {
      setError(
        response.status === 403
          ? "Admin access required."
          : "Could not load operations."
      );
      return;
    }
    setSnapshot((await response.json()) as OperationsSnapshot);
    setError(null);
  };

  useEffect(() => {
    void load();
    const interval = window.setInterval(() => void load(), 15_000);
    return () => window.clearInterval(interval);
  }, []);

  return (
    <AdminPage
      title="Operations"
      lead="Host disk and memory, queues, cron jobs and service readiness. Refreshes every 15 seconds."
      actions={
        <Button variant="outline" onClick={() => void load()}>
          Refresh
        </Button>
      }
    >
      <div className="admin-stack">
        {error && <div className="admin-card p-4 text-sm">{error}</div>}
        <HostSection />
        <TestAlertSection />
        {snapshot && (
          <>
            {snapshot.services && (
              <ServicesSection services={snapshot.services} />
            )}
            <section className="grid gap-3 md:grid-cols-2">
              {snapshot.queues.map((queue) => {
                const warning =
                  queue.waiting > 100 || queue.oldestWaitingAgeMs > 120_000;
                return (
                  <article key={queue.name} className="admin-card p-4">
                    <div className="flex items-center justify-between">
                      <h2 className="font-medium">{queue.name}</h2>
                      {warning ? (
                        <AlertTriangle className="h-4 w-4 text-amber-500" />
                      ) : (
                        <CheckCircle2 className="h-4 w-4 text-emerald-500" />
                      )}
                    </div>
                    <dl className="mt-4 grid grid-cols-3 gap-3 text-sm">
                      <div>
                        <dt className="text-[var(--text-muted)]">Waiting</dt>
                        <dd className="mt-1 text-lg">{queue.waiting}</dd>
                      </div>
                      <div>
                        <dt className="text-[var(--text-muted)]">Active</dt>
                        <dd className="mt-1 text-lg">{queue.active}</dd>
                      </div>
                      <div>
                        <dt className="text-[var(--text-muted)]">Failed</dt>
                        <dd className="mt-1 text-lg">{queue.failed}</dd>
                      </div>
                    </dl>
                    <p className="mt-3 flex items-center gap-2 text-xs text-[var(--text-secondary)]">
                      <Clock3 className="h-3.5 w-3.5" />
                      Oldest wait {Math.round(queue.oldestWaitingAgeMs / 1000)}s
                    </p>
                  </article>
                );
              })}
            </section>
            <section className="admin-card p-4">
              <h2 className="flex items-center gap-2 font-medium">
                <Activity className="h-4 w-4" /> Cron health
              </h2>
              <p className="mt-1 text-xs text-[var(--text-secondary)]">
                {snapshot.cronStates.filter((cron) => cron.overdue).length} late
                of {snapshot.cronStates.length}
              </p>
              <div className="mt-4 divide-y divide-[var(--border-subtle)]">
                {snapshot.cronStates.map((cron) => (
                  <div
                    key={cron.id}
                    className="flex items-center justify-between gap-4 py-3 text-sm"
                  >
                    <span className="flex items-center gap-2">
                      {cron.overdue ? (
                        <AlertTriangle className="h-3.5 w-3.5 text-amber-500" />
                      ) : null}
                      {cron.id}
                      {cron.overdue ? " (late)" : ""}
                    </span>
                    <span className="text-right text-[var(--text-secondary)]">
                      {cron.lastSucceededAt
                        ? new Date(cron.lastSucceededAt).toLocaleString()
                        : "Never ran"}
                    </span>
                  </div>
                ))}
              </div>
            </section>
          </>
        )}
      </div>
    </AdminPage>
  );
}
