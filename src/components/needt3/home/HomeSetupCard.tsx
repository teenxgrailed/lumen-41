"use client";

import { useRouter } from "next/navigation";

import { formatInTimeZone, newDate } from "@/lib/date-utils";
import { useConnections } from "@/lib/needt3/hooks/connections";
import { usePlan } from "@/lib/needt3/hooks/plan";
import { usePushRow } from "@/lib/needt3/hooks/push-row";
import {
  type V3Settings,
  useSettings,
  useTimeZone,
} from "@/lib/needt3/hooks/settings";
import {
  useStoreDistribution,
  useStoreResolved,
} from "@/lib/use-store-distribution";

import { useMcpConnect } from "../connections/useMcpConnect";
import { Button, Row, Surface } from "../ds";
import { openPaywall } from "../paywall/store";

/** How long a new account is offered what it has not set up yet. */
const SETUP_DAYS = 14;

/** A finished onboarding and an account younger than `SETUP_DAYS`. */
export function offersSetup(
  settings: Pick<V3Settings, "createdAt" | "onboardingCompletedAt"> | undefined,
  now: Date = newDate()
): boolean {
  if (!settings?.onboardingCompletedAt || !settings.createdAt) return false;
  const age = now.getTime() - Date.parse(settings.createdAt);
  return age < SETUP_DAYS * 86_400_000;
}

/**
 * Home's "what is left to set up" card for a new account: calendar, reminders,
 * an AI client, the trial. A finished row is gone, and with none left there is
 * no card. Phone and desktop share it. The rows and their requests live in
 * `SetupRows`, so an account the card is not for asks the server nothing more.
 */
export function HomeSetupCard({ className }: { className?: string }) {
  const settings = useSettings();
  return offersSetup(settings.data) ? (
    <SetupRows className={className} />
  ) : null;
}

function SetupRows({ className }: { className?: string }) {
  const router = useRouter();
  const tz = useTimeZone();
  const connections = useConnections();
  const push = usePushRow();
  const ai = useMcpConnect(true);
  const plan = usePlan();
  const store = useStoreDistribution();
  const storeKnown = useStoreResolved();

  // All the rows at once: none may appear late or flash before it is done.
  // A read that failed counts as answered, and its row stays away.
  const aiKnown =
    ai.failed || !!ai.apps?.length || (ai.apps !== null && ai.tokens !== null);
  if (
    connections.isPending ||
    push.state === "loading" ||
    !aiKnown ||
    plan.isPending ||
    !storeKnown
  )
    return null;

  // Offered only where this device can be asked right now (`off`).
  const turnOn = push.actions.find((a) => a.key === "enable");
  const trialEndsAt =
    plan.data?.kind === "trial" && !store ? plan.data.trialEndsAt : null;

  const rows = [
    connections.data &&
      !connections.data.some((c) => c.kind === "calendar") && {
        id: "calendar",
        title: "Connect your calendar",
        line: "Needt plans around your real events",
        button: "Connect",
        label: "Connect your calendar",
        run: () => router.push("/connections"),
      },
    turnOn && {
      id: "reminders",
      title: "Reminders",
      line: "Five minutes before each task",
      button: "Turn on",
      label: "Turn on reminders",
      run: turnOn.onClick,
      disabled: turnOn.disabled,
    },
    !ai.failed &&
      ai.apps?.length === 0 &&
      ai.tokens?.length === 0 && {
        id: "ai",
        title: "Your AI",
        line: "Use Needt from Claude or ChatGPT",
        button: "Connect",
        label: "Connect your AI",
        run: () => router.push("/connections#ai"),
      },
    trialEndsAt && {
      id: "plan",
      title: `Pro until ${formatInTimeZone(newDate(trialEndsAt), tz, "MMM d")}`,
      line: "Pick a plan any time",
      button: "Plans",
      label: "See plans",
      run: () => openPaywall(),
    },
  ].flatMap((row) => (row ? [row] : []));

  if (!rows.length) return null;
  return (
    <Surface as="section" className={className} aria-label="Finish setting up">
      {rows.map((row) => (
        <Row
          key={row.id}
          variant="grouped"
          title={row.title}
          meta={row.line}
          trail={
            <Button
              aria-label={row.label}
              data-setup-row={row.id}
              disabled={"disabled" in row && row.disabled}
              onClick={row.run}
            >
              {row.button}
            </Button>
          }
        />
      ))}
    </Surface>
  );
}
