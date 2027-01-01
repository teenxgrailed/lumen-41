import { NEEDT_PRICING } from "@/lib/creem/config";

/** The six screens, in order, and the one that writes the week. */
export const STEPS3 = [
  "tasks",
  "week",
  "cats",
  "days",
  "account",
  "verify",
  "opening",
] as const;
export type Step3 = (typeof STEPS3)[number];

/** Screens that count towards "n of 6": all but the opening. */
export const COUNTED3: readonly Step3[] = STEPS3.filter((s) => s !== "opening");

/** The header groups the steps into parts people can read. */
export const PHASES: ReadonlyArray<readonly [string, readonly Step3[]]> = [
  ["Your task", ["tasks", "week"]],
  ["Your week", ["cats", "days"]],
  ["Account", ["account", "verify"]],
];

/** Dark screens. */
export const DARK_STEPS: readonly Step3[] = ["opening"];

/** They move on by themselves, so the browser's Back never stops on them. */
export const PASSING_STEPS: readonly Step3[] = ["verify"];

/**
 * Everything after "account" belongs to an account: confirming it and writing
 * the week. Without a session the flow stops on "account" (the page redirects
 * there, the client clamps to it).
 */
export const ACCOUNT_STEP_INDEX = STEPS3.indexOf("account");

/** The furthest screen a visitor may stand on, with or without a session. */
export const clampStepForSession = (index: number, signedIn: boolean) =>
  signedIn ? index : Math.min(index, ACCOUNT_STEP_INDEX);

export const isStep = (v: unknown): v is Step3 =>
  typeof v === "string" && (STEPS3 as readonly string[]).includes(v);

export const longDate = (d: Date) =>
  d.toLocaleDateString("en", {
    weekday: "short",
    day: "numeric",
    month: "short",
  });

export const giftEndFromNow = () => {
  const d = new Date();
  d.setDate(d.getDate() + NEEDT_PRICING.trialDays);
  return d;
};

/**
 * Screens the setup used to have. Their addresses are still out there, in
 * confirmation mails ("plans", "gift"), in open tabs and in checkouts that
 * were under way when the flow changed ("card", "bar").
 */
const GONE: Readonly<Record<string, Step3>> = {
  welcome: "tasks",
  name: "tasks",
  repeats: "cats",
  priority: "cats",
  rhythm: "days",
  calendar: "days",
  thinking: "week",
  notify: "days",
  gift: "opening",
  plans: "opening",
  card: "opening",
  bar: "opening",
};

/** The step an address names. */
export const stepFromAddress = (v: string | undefined): string | undefined =>
  v === undefined ? v : (GONE[v] ?? v);
