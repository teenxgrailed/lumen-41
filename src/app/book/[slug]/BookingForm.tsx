"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

import {
  CalendarDays,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Loader2,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NeedtPicker } from "@/components/ui/needt-picker";

import { addDays, formatInTimeZone, newDate } from "@/lib/date-utils";

type Slot = { start: string; end: string };

const DAYS_PER_PAGE = 7;
const TAKEN = "Someone just took this time. Pick another one.";

const zoneList = (current: string) => {
  const all =
    (
      Intl as unknown as { supportedValuesOf?: (key: string) => string[] }
    ).supportedValuesOf?.("timeZone") ?? [];
  return all.includes(current) ? all : [current, ...all];
};

const show = (
  iso: string,
  timeZone: string,
  options: Intl.DateTimeFormatOptions
) =>
  new Intl.DateTimeFormat(undefined, { ...options, timeZone }).format(
    newDate(iso)
  );

const DAY = { weekday: "long", month: "short", day: "numeric" } as const;
const TIME = { hour: "numeric", minute: "2-digit" } as const;

export function BookingForm({
  slug,
  horizonDays,
}: {
  slug: string;
  horizonDays: number;
}) {
  /** The guest's zone; null until the browser has said which. */
  const [zone, setZone] = useState<string | null>(null);
  const [week, setWeek] = useState(0);
  const [slots, setSlots] = useState<Slot[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setZone(Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC");
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadFailed(false);
    // A day early: the guest's first day starts before the same hour of ours.
    const from =
      week === 0
        ? ""
        : `?from=${addDays(newDate(), week * DAYS_PER_PAGE - 1).toISOString()}`;
    try {
      const response = await fetch(
        `/api/public/booking/${encodeURIComponent(slug)}/slots${from}`
      );
      if (!response.ok) throw new Error(String(response.status));
      setSlots(((await response.json()) as { slots: Slot[] }).slots);
    } catch {
      setSlots([]);
      setLoadFailed(true);
    } finally {
      setLoading(false);
    }
  }, [slug, week]);

  useEffect(() => {
    void load();
  }, [load]);

  /** This page's seven days on the guest's calendar, with their free times. */
  const days = useMemo(() => {
    if (!zone) return [];
    const key = (date: Date) => formatInTimeZone(date, zone, "yyyy-MM-dd");
    const first = week * DAYS_PER_PAGE;
    const wanted = new Set(
      Array.from({ length: DAYS_PER_PAGE }, (_, i) =>
        key(addDays(newDate(), first + i))
      )
    );
    const grouped = new Map<string, Slot[]>();
    for (const slot of slots) {
      const day = key(newDate(slot.start));
      if (!wanted.has(day)) continue;
      grouped.set(day, [...(grouped.get(day) ?? []), slot]);
    }
    return [...grouped.entries()];
  }, [slots, zone, week]);

  const zones = useMemo(
    () => (zone ? zoneList(zone).map((z) => ({ value: z, label: z })) : []),
    [zone]
  );

  const lastWeek = Math.floor(horizonDays / DAYS_PER_PAGE);

  function turn(step: number) {
    setSelected(null);
    setError(null);
    setWeek((current) => Math.min(lastWeek, Math.max(0, current + step)));
  }

  async function submit() {
    if (!selected || !zone || !name.trim() || !email.trim()) return;
    setSubmitting(true);
    setError(null);
    try {
      const response = await fetch(
        `/api/public/booking/${encodeURIComponent(slug)}`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Idempotency-Key": crypto.randomUUID(),
          },
          body: JSON.stringify({
            guestName: name,
            guestEmail: email,
            start: selected,
            timeZone: zone,
          }),
        }
      );
      if (response.ok) {
        setConfirmed(true);
      } else if (response.status === 409) {
        setSelected(null);
        setError(TAKEN);
        await load();
      } else {
        setError(
          response.status === 429
            ? "Too many tries. Wait a few minutes and try again."
            : "Booking failed. Check your name and email, then try again."
        );
      }
    } catch {
      setError("Booking failed. Check your connection and try again.");
    } finally {
      setSubmitting(false);
    }
  }

  if (confirmed && selected && zone) {
    return (
      <div className="rounded-2xl border border-border bg-card p-8 text-center shadow-lg">
        <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-foreground text-background">
          <Check className="h-5 w-5" />
        </span>
        <h2 className="mt-5 text-xl font-semibold">You’re booked</h2>
        <p className="mt-2 text-sm">
          {show(selected, zone, DAY)}, {show(selected, zone, TIME)} ({zone})
        </p>
        <p className="mt-2 text-sm text-muted-foreground">
          A confirmation has been sent to {email}.
        </p>
      </div>
    );
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
      <div className="rounded-2xl border border-border bg-card p-5 shadow-lg">
        <div className="mb-4 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-medium">
            <CalendarDays className="h-4 w-4" /> Choose a time
          </div>
          <div className="flex gap-1">
            <Button
              variant="ghost"
              size="icon"
              className="h-11 w-11"
              aria-label="Earlier days"
              disabled={week === 0 || loading}
              onClick={() => turn(-1)}
            >
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="h-11 w-11"
              aria-label="Later days"
              disabled={week >= lastWeek || loading}
              onClick={() => turn(1)}
            >
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        </div>
        <div className="mb-5">
          <p className="mb-1 text-xs text-muted-foreground">
            Times are in your time zone
          </p>
          <NeedtPicker
            mode="searchable"
            ariaLabel="Your time zone"
            className="min-h-11 w-full"
            value={zone ?? ""}
            options={zones}
            onValueChange={setZone}
            disabled={!zone}
            searchPlaceholder="Search time zones"
          />
        </div>
        {error === TAKEN ? (
          <p className="mb-4 text-sm text-destructive" role="alert">
            {error}
          </p>
        ) : null}
        {loading || !zone ? (
          <Loader2 className="mx-auto my-16 h-5 w-5 animate-spin" />
        ) : loadFailed ? (
          <div className="py-12 text-center text-sm">
            <p role="alert">Could not load the times.</p>
            <Button
              variant="outline"
              className="mt-3 h-11"
              onClick={() => void load()}
            >
              Try again
            </Button>
          </div>
        ) : (
          <div className="space-y-6">
            {days.map(([day, daySlots]) => (
              <section key={day}>
                <h3 className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
                  {show(daySlots[0].start, zone, DAY)}
                </h3>
                <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                  {daySlots.map((slot) => (
                    <button
                      key={slot.start}
                      type="button"
                      aria-pressed={selected === slot.start}
                      onClick={() => {
                        setSelected(slot.start);
                        setError(null);
                      }}
                      className={`min-h-11 rounded-lg border px-2 text-sm transition ${
                        selected === slot.start
                          ? "border-foreground bg-foreground text-background shadow-sm"
                          : "border-border bg-background hover:border-foreground/40"
                      }`}
                    >
                      {show(slot.start, zone, TIME)}
                    </button>
                  ))}
                </div>
              </section>
            ))}
            {days.length === 0 && (
              <p className="py-12 text-center text-sm text-muted-foreground">
                No free times in these days.
              </p>
            )}
          </div>
        )}
      </div>
      <aside className="h-fit rounded-2xl border border-border bg-card p-5 shadow-lg">
        <div className="mb-4 flex items-center gap-2 text-sm font-medium">
          <Clock className="h-4 w-4" /> Your details
        </div>
        <div className="space-y-3">
          <Input
            value={name}
            onChange={(event) => setName(event.target.value)}
            aria-label="Your name"
            placeholder="Your name"
            autoComplete="name"
          />
          <Input
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            aria-label="Your email"
            placeholder="you@example.com"
            type="email"
            autoComplete="email"
          />
          {error && error !== TAKEN && (
            <p className="text-sm text-destructive" role="alert">
              {error}
            </p>
          )}
          <Button
            className="h-11 w-full"
            disabled={!selected || !name.trim() || !email.trim() || submitting}
            onClick={submit}
          >
            {submitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Confirm booking
          </Button>
          <p className="text-xs leading-5 text-muted-foreground">
            The time is checked again before it is confirmed.
          </p>
        </div>
      </aside>
    </div>
  );
}
