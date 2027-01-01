"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { signIn } from "next-auth/react";
import Link from "next/link";

import "@/styles/onboarding-entry.css";
import "@/styles/onboarding/ob3-desk.css";
import "@/styles/onboarding/ob3.css";

import { AgeConfirm } from "@/components/needt3/auth/AgeConfirm";
import { BrandIcon } from "@/components/needt3/brand/BrandIcon";
import { Button } from "@/components/needt3/ds/Button";
import { Glyph, type GlyphName } from "@/components/needt3/glyphs/Glyph";

import { AGE_CONFIRM_REQUIRED_MESSAGE } from "@/lib/auth/age-confirmation-copy";
import { afterOnboardingPath } from "@/lib/auth/post-auth-path";
import { V3_FONT_CLASSES } from "@/lib/needt3/fonts";
import { usePageRestore } from "@/lib/needt3/use-page-restore";
import {
  EXAMPLE_PICKS,
  type OnboardingAnswers,
  openingAnswers,
} from "@/lib/onboarding/answers";
import {
  AREAS,
  CATALOG_TASKS,
  WEEKDAY_SHORT,
  areaById,
} from "@/lib/onboarding/catalog";
import { dur, durH, hhmm } from "@/lib/onboarding/format";
import type { OwnPlace, WeekPlan } from "@/lib/onboarding/plan";
import type { CommitResult } from "@/lib/onboarding/server";

import { Ob3Sky } from "./Ob3Sky";
import { WarmApp } from "./WarmApp";
import {
  commitWeek,
  confirmAge,
  emailVerified,
  fetchPlan,
  fetchSavedAnswers,
  publicSignupOpen,
  registerEmail,
  resendVerification,
  saveAnswersRemote,
  signInProviders,
  startGift,
} from "./ob3-api";
import { takeEarlyLine } from "./ob3-early-tap";
import { dayWords, readLine } from "./ob3-line";
import {
  clearOwnedDraft,
  readOwnedDraft,
  writeOwnedDraft,
} from "./ob3-owned-draft";
import { untilAnswered, worthAsking } from "./ob3-retry";
import {
  ACCOUNT_STEP_INDEX,
  COUNTED3,
  DARK_STEPS,
  PASSING_STEPS,
  PHASES,
  STEPS3,
  type Step3,
  clampStepForSession,
  giftEndFromNow,
  isStep,
  longDate,
} from "./ob3-steps";
import {
  Bump,
  Check3,
  Head,
  Mark3,
  Seg,
  Spin3,
  Stepper,
  Toggle,
  cx3,
} from "./ob3-ui";
import {
  clearVisitorDraft,
  readVisitorDraft,
  writeVisitorDraft,
} from "./ob3-visitor-draft";

/* The setup in six screens (owner's decision, 1 January 2027): one line of the
   person's own first, where it landed second, and only then the areas, the
   days and the account. The calendar, reminders, their AI and the plans are a
   card on Home. The plan is the scheduling engine's, the account a real
   sign-in, and the 14 days of Pro start with it. */

export interface Ob3Session {
  userId: string;
  verified: boolean;
  email: string | null;
}

type Acct = "apple" | "google" | "email" | null;

const DRAFT_KEY = "ob3-draft";

interface Draft {
  a: OnboardingAnswers;
  /** What stands in the first field, added or not. */
  line?: string;
  acct?: Acct;
  giftEnd?: string | null;
}

const readDraft = (): Draft | null => {
  try {
    const raw = sessionStorage.getItem(DRAFT_KEY);
    return raw ? (JSON.parse(raw) as Draft) : null;
  } catch {
    return null;
  }
};
/* The week is written: from here on the account holds the answers, and this
   tab keeps no copy, also when Back loads one of the last screens again. */
const WRITTEN_KEY = "ob3-week-written";
const weekWritten = () => {
  try {
    return sessionStorage.getItem(WRITTEN_KEY) === "1";
  } catch {
    return false;
  }
};
const setWeekWritten = (written: boolean) => {
  try {
    if (written) {
      sessionStorage.setItem(WRITTEN_KEY, "1");
      sessionStorage.removeItem(DRAFT_KEY);
    } else sessionStorage.removeItem(WRITTEN_KEY);
  } catch {
    /* blocked storage holds no draft either */
  }
};
/** A draft still holding the opening defaults says nothing about the person. */
const untouched = ({ a, line }: Pick<Draft, "a" | "line">) =>
  !line?.trim() && JSON.stringify(a) === JSON.stringify(openingAnswers());
const writeDraft = (d: Draft) => {
  try {
    sessionStorage.setItem(DRAFT_KEY, JSON.stringify(d));
  } catch {
    /* private window: the flow still works, it just cannot survive a redirect */
  }
};

/* Register answers the same for a new and a taken address, so a refused
   sign-in here usually means the address already has another password. */
const SIGN_IN_FAILED =
  "Could not sign you in. Already have an account with this email?";

export function Ob3Flow({
  session,
  startStep,
}: {
  session: Ob3Session | null;
  startStep?: string;
}) {
  /* Read inside `go`, so a sign-up that just succeeded can move on before
     the next render; the server's session prop is only the starting value. */
  const signedIn = useRef(Boolean(session));
  const [k, setK] = useState(() => {
    const i = isStep(startStep) ? STEPS3.indexOf(startStep) : 0;
    return clampStepForSession(Math.max(0, i), signedIn.current);
  });
  const [dir, setDir] = useState(1);
  const [a, setA] = useState<OnboardingAnswers>(openingAnswers);
  const set = useCallback(
    (patch: Partial<OnboardingAnswers>) => setA((x) => ({ ...x, ...patch })),
    []
  );
  const [line, setLine] = useState("");
  const [plan, setPlan] = useState<WeekPlan | null>(null);
  const [planErr, setPlanErr] = useState<string | null>(null);
  const [acct, setAcct] = useState<Acct>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [emailOpen, setEmailOpen] = useState(false);
  const [authBusy, setAuthBusy] = useState<string | null>(null);
  const [authErr, setAuthErr] = useState<string | null>(null);
  const [providers, setProviders] = useState<string[] | null>(null);
  const [signupOpen, setSignupOpen] = useState(true);
  /* "I'm 16 or older and agree to the Terms and Privacy Policy": every new
     account asks for it; with sign-up closed there is nothing to confirm. */
  const [ageChecked, setAgeChecked] = useState(false);
  const ageOk = ageChecked || !signupOpen;
  const [resent, setResent] = useState(false);
  const [giftOn, setGiftOn] = useState(false);
  const [giftEnd, setGiftEnd] = useState<Date>(giftEndFromNow);
  const [commit, setCommit] = useState<
    | { state: "run" }
    | { state: "ok"; r: CommitResult }
    | { state: "err"; msg: string }
  >({ state: "run" });
  const [commitTry, setCommitTry] = useState(0);
  /* Back from a checkout opened before the plans left the setup
     (`?billing=success`): the payment is on its way to the account. */
  const [paid, setPaid] = useState(false);
  const mainRef = useRef<HTMLElement | null>(null);

  const step: Step3 = STEPS3[k];

  /* False while a later screen, opened with no draft of its own (the mail
     link in a new tab or another browser), reads what the account saved:
     nothing may write the defaults meanwhile. */
  const [restored, setRestored] = useState(false);
  /* That read failed. Nothing goes on until it works: answers saved from
     another device would be written over with what this browser has. */
  const [readFailed, setReadFailed] = useState(false);
  /* Whose answers these are, once there is an account: a new tab reads them
     back by this address. */
  const owner = useRef(session?.email ?? null);
  /* A draft survives the sign-in redirect. The answers also survive a reload
     and a closed tab: the flow goes on, already filled in. */
  useEffect(() => {
    const tab = readDraft();
    if (signedIn.current) clearVisitorDraft();
    /* The bare address is a new start, not a step back into the last one. */
    if (!isStep(startStep)) setWeekWritten(false);
    const mine = owner.current ? readOwnedDraft<Draft>(owner.current) : null;
    /* A visitor's own answers from a tab that is gone, and where they were. */
    const left = tab || signedIn.current ? null : readVisitorDraft();
    /* This tab's own answers first, else what the account left in another. */
    const d = tab?.a && !untouched(tab) ? tab : (mine ?? tab);
    const from = d?.a ? d : left;
    if (from) {
      setA(from.a);
      setLine(from.line ?? from.a.own[0]?.line ?? "");
    }
    if (from === left && left && !isStep(startStep) && isStep(left.step))
      setK(clampStepForSession(STEPS3.indexOf(left.step), false));
    /* An address in the middle, with nothing said yet: from the beginning. */
    const said = from && (from.a.own.length || from.a.picks.length);
    if (
      !said &&
      !weekWritten() &&
      isStep(startStep) &&
      STEPS3.indexOf(startStep) < ACCOUNT_STEP_INDEX
    )
      setK(0);
    /* Typed before the page could answer. */
    const early = takeEarlyLine();
    if (early) setLine(early);
    if (
      d &&
      isStep(startStep) &&
      STEPS3.indexOf(startStep) > ACCOUNT_STEP_INDEX
    ) {
      setAcct(d.acct ?? null);
      if (d.giftEnd) setGiftEnd(new Date(d.giftEnd));
    }
    const params = new URLSearchParams(window.location.search);
    const q = params.get("acct");
    if (q === "apple" || q === "google") setAcct(q);
    if (params.get("billing") === "success") setPaid(true);
    const late =
      signedIn.current &&
      isStep(startStep) &&
      STEPS3.indexOf(startStep) > ACCOUNT_STEP_INDEX;
    if (!late || (d?.a && !untouched(d))) {
      setRestored(true);
      return;
    }
    // Confirmed with nothing to plan from: ask, rather than invent a week.
    // Kept at sign-up counts, even with every default left as it was.
    readSaved(!mine && params.get("from") === "confirm");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const askAgain = useRef(false);
  const readSaved = (ask: boolean) => {
    askAgain.current = ask;
    setReadFailed(false);
    void fetchSavedAnswers().then(
      (saved) => {
        if (saved) setA(saved);
        else if (askAgain.current) setK(0);
        setRestored(true);
      },
      (e: Error & { status?: number }) => {
        /* Signed out meanwhile, or the address not confirmed: trying again
           cannot help, so go where it is put right. The drafts stay. */
        if (e.status === 401) {
          const here = window.location.pathname + window.location.search;
          window.location.assign(
            `/auth/signin?callbackUrl=${encodeURIComponent(here)}`
          );
        } else if (e.status === 403) {
          readAfterConfirm.current = true;
          setAcct("email");
          setK(STEPS3.indexOf("verify"));
        } else setReadFailed(true);
      }
    );
  };
  /* The browser's Back and Forward walk the screens instead of leaving, and a
     reload stays on the screen: each one has its own address and entry. Held
     while the week is written. */
  const here = useRef<Step3 | null>(null);
  const fromHistory = useRef(false);
  const holdBack = useRef(false);
  /* What stands behind the end: the last question. */
  const lastChoice: Step3 = "days";
  holdBack.current = step === "opening";
  useEffect(() => {
    const before = here.current;
    here.current = step;
    if (before === step) return;
    if (fromHistory.current) {
      fromHistory.current = false;
      return;
    }
    /* The address people arrive at stays as it is: it carries the provider's
       answer, the checkout's result or the campaign. */
    if (!before) {
      window.history.replaceState({ ...window.history.state, ob3: step }, "");
      return;
    }
    /* Opening writes the week: no address may open it again. */
    if (step === "opening") return;
    const state = { ob3: step };
    const url = `/start?step=${step}`;
    /* Screens that go on by themselves, and the sign-up form once it is done,
       leave no entry to come back to. */
    if (
      PASSING_STEPS.includes(before) ||
      (before === "account" && signedIn.current)
    )
      window.history.replaceState(state, "", url);
    else window.history.pushState(state, "", url);
  }, [step]);
  useEffect(() => {
    const walked = (e: PopStateEvent) => {
      const to = (e.state as { ob3?: unknown } | null)?.ob3;
      if (!isStep(to)) return;
      const now = here.current;
      if (holdBack.current) {
        window.history.pushState(
          { ob3: lastChoice },
          "",
          `/start?step=${lastChoice}`
        );
        return;
      }
      const n = clampStepForSession(STEPS3.indexOf(to), signedIn.current);
      if (now === STEPS3[n]) return;
      fromHistory.current = true;
      setDir(now && n > STEPS3.indexOf(now) ? 1 : -1);
      setK(n);
      if (mainRef.current) mainRef.current.scrollTop = 0;
    };
    window.addEventListener("popstate", walked);
    return () => window.removeEventListener("popstate", walked);
  }, []);
  const readAfterConfirm = useRef(false);
  useEffect(() => {
    if (!readAfterConfirm.current || step === "verify" || step === "account")
      return;
    readAfterConfirm.current = false;
    readSaved(askAgain.current);
  }, [step]);
  useEffect(() => {
    if (!restored || weekWritten()) return;
    const d: Draft = { a, line, acct, giftEnd: giftEnd.toISOString() };
    writeDraft(d);
    if (untouched(d)) {
      /* An emptied field is not brought back in the next tab. */
      if (!signedIn.current) clearVisitorDraft();
      return;
    }
    if (owner.current) writeOwnedDraft(owner.current, d);
    else if (!signedIn.current) writeVisitorDraft({ a, step, line });
  }, [restored, a, line, acct, giftEnd, step]);

  const go = useCallback(
    (n: number) => {
      setDir(n > k ? 1 : -1);
      setK(
        clampStepForSession(
          Math.max(0, Math.min(STEPS3.length - 1, n)),
          signedIn.current
        )
      );
      if (mainRef.current) mainRef.current.scrollTop = 0;
    },
    [k]
  );
  const goTo = (s: Step3) => go(STEPS3.indexOf(s));
  const next = () => {
    /* Back behind the sign-up and forward again: the account is made. */
    if (step === "days" && signedIn.current) {
      setAcct((x) => x ?? "email");
      goTo(session?.verified ? "opening" : "verify");
    } else go(k + 1);
  };
  const back = () => goTo(STEPS3[Math.max(0, k - 1)]);

  const canNext =
    step === "tasks"
      ? Boolean(line.trim())
      : step === "week"
        ? Boolean(plan)
        : step === "days"
          ? a.workdays.length > 0 && a.hours.end - a.hours.start >= 3
          : true;

  /* Where the tasks stand. The engine answers in well under a second; one lost
     request is made good before anyone reads about it. */
  const runPlan = useCallback(() => {
    setPlanErr(null);
    return untilAnswered(
      () => fetchPlan(a, a.seed),
      (p) => {
        setPlanErr(null);
        setPlan(p);
      },
      {
        again: worthAsking,
        failed: (e, tries) => {
          if (tries > 1 || !worthAsking(e)) setPlanErr(e.message);
        },
      }
    );
  }, [a]);
  const [planTry, setPlanTry] = useState(0);
  useEffect(() => {
    if (!restored || (step !== "week" && step !== "account")) return;
    if (!a.own.length && !a.picks.length) return;
    return runPlan();
  }, [restored, step, runPlan, a, planTry]);

  /* ── account ── */
  useEffect(() => {
    if (step !== "account") return;
    if (session) {
      setAcct((x) => x ?? "email");
      goTo(session.verified ? "opening" : "verify");
      return;
    }
    const stops = [
      untilAnswered(signInProviders, setProviders),
      untilAnswered(publicSignupOpen, setSignupOpen),
    ];
    return () => stops.forEach((stop) => stop());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step]);

  const oauth = (id: "apple" | "google") => {
    if (!ageOk) {
      setAuthErr(AGE_CONFIRM_REQUIRED_MESSAGE);
      return;
    }
    setAuthBusy(id);
    setAuthErr(null);
    writeDraft({ a, line, acct: id, giftEnd: giftEnd.toISOString() });
    void confirmAge()
      .then(() => signIn(id, { callbackUrl: `/start?step=verify&acct=${id}` }))
      .catch(() => {
        setAuthBusy(null);
        setAuthErr("Could not open the sign-in. Try again.");
      });
  };
  const okMail = /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(email.trim());
  const emailSignUp = async () => {
    if (!ageOk) {
      setAuthErr(AGE_CONFIRM_REQUIRED_MESSAGE);
      return;
    }
    setAuthBusy("email");
    setAuthErr(null);
    try {
      await registerEmail(email.trim(), password, "", true);
      const r = await signIn("credentials", {
        email: email.trim(),
        password,
        redirect: false,
      });
      if (r?.error) throw new Error(SIGN_IN_FAILED);
      signedIn.current = true;
      owner.current = email.trim();
      clearVisitorDraft();
      /* Kept even with every default: the mail link opens another tab. */
      writeOwnedDraft(owner.current, {
        a,
        line,
        acct: "email",
        giftEnd: giftEnd.toISOString(),
      });
      setAcct("email");
      goTo("verify");
    } catch (e) {
      setAuthErr(e instanceof Error ? e.message : "Something went wrong.");
    } finally {
      setAuthBusy(null);
    }
  };

  /* verify: Apple and Google come back confirmed; an email waits for its link */
  useEffect(() => {
    if (step !== "verify") return;
    let alive = true;
    if (acct === "apple" || acct === "google") {
      const t = setTimeout(() => goTo("opening"), 1700);
      return () => clearTimeout(t);
    }
    const poll = async () => {
      if (await emailVerified()) {
        if (alive) setTimeout(() => goTo("opening"), 900);
        return true;
      }
      return false;
    };
    const id = setInterval(async () => {
      if (await poll()) clearInterval(id);
    }, 3000);
    void poll();
    return () => {
      alive = false;
      clearInterval(id);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, acct]);

  /* The account is confirmed: save the answers and start the 14 days, once. */
  const gifted = useRef<Promise<void> | null>(null);
  const startAccount = () => {
    if (gifted.current) return gifted.current;
    /* Back from the app: all of it is done. */
    if (weekWritten()) return (gifted.current = Promise.resolve());
    /* Opening defaults say nothing: never write them over saved answers. */
    if (!untouched({ a })) void saveAnswersRemote(a).catch(() => undefined);
    gifted.current = startGift()
      .then((g) => {
        if (!g.started) return;
        setGiftOn(true);
        if (g.endsAt) setGiftEnd(new Date(g.endsAt));
      })
      .catch(() => undefined);
    return gifted.current;
  };

  usePageRestore(() => {
    /* Back from the app onto the page as it was left: "Opening your week"
       has nothing more to do, so show the choice before it. */
    if (step === "opening" && commit.state === "ok")
      setK(STEPS3.indexOf(lastChoice));
  });

  /* opening: write the week for real, then Home */
  useEffect(() => {
    if (step !== "opening" || !restored) return;
    let alive = true;
    setCommit({ state: "run" });
    const started = Date.now();
    /* After the gift: Free holds fewer habits than a week may have. */
    startAccount()
      .then(() => commitWeek(a))
      .then((r) => {
        /* Onboarding is complete: the kept answers have done their work. */
        owner.current = null;
        clearOwnedDraft();
        setWeekWritten(true);
        if (!alive) return;
        setCommit({ state: "ok", r });
        const wait = Math.max(0, 1600 - (Date.now() - started));
        setTimeout(() => {
          /* The link that brought the person, else Home. */
          if (alive)
            window.location.assign(afterOnboardingPath("/today", { paid }));
        }, wait);
      })
      .catch(
        (e: Error) => alive && setCommit({ state: "err", msg: e.message })
      );
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, commitTry, restored]);

  useEffect(() => {
    const kd = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.tagName === "INPUT") return;
      if (
        e.key === "Enter" &&
        /* A focused button or link does its own action, nothing else. */
        !t.closest?.("button, a[href]") &&
        canNext &&
        !readFailed &&
        !["opening", "verify", "account"].includes(step)
      )
        onCta();
      if (e.key === "Escape" && k > 0 && step !== "opening") back();
    };
    window.addEventListener("keydown", kd);
    return () => window.removeEventListener("keydown", kd);
  });

  /* ── answers ── */
  const toggleIn = <T,>(arr: T[], v: T) =>
    arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v];
  /** The line becomes the person's task, and takes the place of the last one. */
  const placeLine = () => {
    const text = line.trim();
    if (!text) return;
    /* The same line again keeps what was changed about it since. */
    if (a.own[0]?.line !== text) {
      /* Examples the person took stay, with their areas; the rest was only
         there to show how it works. */
      const taken = a.picks.filter((id) => !a.examples.includes(id));
      setPlan(null);
      set({
        own: [readLine(text, new Date())],
        ...(a.own.length
          ? {}
          : { picks: taken, examples: [], areas: taken.map(areaOfTask) }),
      });
    }
    go(k + 1);
  };
  const showExamples = () => {
    setPlan(null);
    setLine("");
    set({
      own: [],
      picks: [...EXAMPLE_PICKS],
      examples: [...EXAMPLE_PICKS],
      areas: EXAMPLE_PICKS.map(areaOfTask),
      timing: "time",
    });
    go(k + 1);
  };
  /** Somebody else's example, now theirs; a second tap gives it back. */
  const claim = (id: string) => set({ examples: toggleIn(a.examples, id) });

  const ci = COUNTED3.indexOf(step);
  const justDay = a.timing === "day";
  const first = plan?.own[0] ?? null;
  const noIdea = a.own.length === 0;

  const H: Record<Step3, [string, string | null]> = {
    tasks: [
      "What do you have to *do* this week?",
      "One real thing. Needt finds a place for it.",
    ],
    week: noIdea
      ? ["Here is an *example*", "Tap one to make it yours, or write your own."]
      : [
          first ? `It fits *${dayWords(first.date)}*` : "Finding a *place*",
          first
            ? justDay && !first.said
              ? "Needt picks a day with room, no hours."
              : first.said
                ? "At the time you wrote."
                : first.time
                  ? `Needt took the first free ${dur(first.minutes)}.`
                  : "Needt finds the hour when that week comes."
            : null,
        ],
    cats: [
      `What ${noIdea ? "" : "else "}fills your *week*?`,
      "Tap in order: the first one comes first when the week is tight.",
    ],
    days: [
      "Which days do you *work*?",
      justDay
        ? "Work tasks stay on these days."
        : "Work tasks stay on workdays, inside these hours.",
    ],
    account: [
      "Save your *week*",
      "Make an account so it is still here tomorrow, on every device.",
    ],
    verify: [
      acct === "email" ? "Check your *inbox*" : "Email *confirmed*",
      acct === "email"
        ? `We sent a link to ${email || session?.email || "your email"}. Open it and this page moves on by itself.`
        : `${acct === "apple" ? "Apple" : "Google"} already checked it for us.`,
    ],
    opening: ["Opening your *week*", null],
  };

  let body: React.ReactNode = null;
  let cta: string | null = "Continue";
  let alt: React.ReactNode = null;
  let foot: React.ReactNode = null;
  let sec: React.ReactNode = null;

  if (step === "tasks") {
    cta = "Find a place for it";
    alt = (
      <button
        type="button"
        className="ob3-link ob3-alt-reshuffle"
        onClick={showExamples}
      >
        Nothing comes to mind
      </button>
    );
    sec = (
      <button type="button" className="ob3-pill" onClick={showExamples}>
        Nothing comes to mind
      </button>
    );
    body = (
      <div className="ob3-add ob3-line">
        <input
          value={line}
          onChange={(e) => setLine(e.target.value.slice(0, 200))}
          onKeyDown={(e) => {
            if (e.key === "Enter") placeLine();
          }}
          placeholder="Call the landlord"
          aria-label="One thing you have to do this week"
          enterKeyHint="go"
          autoComplete="off"
        />
      </div>
    );
  } else if (step === "week") {
    cta = noIdea ? "Write my own" : "Looks good";
    alt = noIdea ? (
      <button
        type="button"
        className="ob3-link"
        onClick={() => go(k + 1)}
        disabled={!plan}
      >
        {a.examples.length < a.picks.length ? "Continue" : "Keep the examples"}
      </button>
    ) : null;
    body = (
      <>
        {noIdea ? null : (
          <Seg
            small
            value={a.timing}
            onChange={(timing) => set({ timing })}
            options={[
              ["time", "At a time"],
              ["day", "Just the day"],
            ]}
          />
        )}
        {plan ? (
          noIdea ? (
            <Examples plan={plan} examples={a.examples} onTap={claim} />
          ) : first ? (
            <OwnDay
              place={first}
              plan={plan}
              lunch={a.lunch}
              hour={!justDay || first.said}
              onTime={(time) => {
                /* An hour that has passed today is the next one. */
                const ahead =
                  new Date(`${first.date}T${time}:00`).getTime() > Date.now();
                set({
                  own: a.own.map((o) =>
                    o.id === first.id
                      ? { ...o, day: ahead ? first.date : null, time }
                      : o
                  ),
                });
              }}
            />
          ) : null
        ) : planErr ? null : (
          <span className="ob3-find" role="status" aria-label="Finding a place">
            <Spin3 />
          </span>
        )}
        {planErr ? (
          <p className="ob3-err" role="alert">
            {planErr}{" "}
            <button
              type="button"
              className="ob3-link"
              onClick={() => setPlanTry((n) => n + 1)}
            >
              Try again
            </button>
          </p>
        ) : null}
        {noIdea || !first ? null : (
          <p className="ob3-note">
            {justDay
              ? "Your next tasks get a day, not an hour. Change it in Settings."
              : "Tap the time to change it. You can add more after this."}
          </p>
        )}
      </>
    );
  } else if (step === "cats") {
    body = (
      <div className="ob3-cats">
        {AREAS.map((c, i) => {
          const at = a.areas.indexOf(c.id);
          return (
            <button
              type="button"
              key={c.id}
              className={cx3("ob3-cat", at >= 0 && "is-on")}
              style={{ "--i": i, "--cc": c.color } as never}
              onClick={() => set({ areas: toggleIn(a.areas, c.id) })}
              aria-pressed={at >= 0}
            >
              <span className="ob3-cat-ic">
                <Glyph name={c.glyph as GlyphName} size={22} />
              </span>
              <b>{c.name}</b>
              <small>{c.sub}</small>
              <span className="ob3-cat-tick">{at >= 0 ? at + 1 : null}</span>
            </button>
          );
        })}
      </div>
    );
    foot = (
      <Bump k={a.areas.length}>
        {a.areas.length
          ? `${a.areas.length} area${a.areas.length === 1 ? "" : "s"}`
          : "None is fine too"}
      </Bump>
    );
  } else if (step === "days") {
    body = (
      <div className="ob3-form">
        <div className="ob3-dayp" role="group" aria-label="Workdays">
          {WEEKDAY_SHORT.map((s, d) => (
            <button
              type="button"
              key={s}
              className={a.workdays.includes(d) ? "is-on" : ""}
              onClick={() => set({ workdays: toggleIn(a.workdays, d).sort() })}
              aria-pressed={a.workdays.includes(d)}
            >
              <b>{s.slice(0, 2)}</b>
            </button>
          ))}
        </div>
        {justDay ? null : (
          <>
            <div className="ob3-field">
              <span>Workday hours</span>
              <div className="ob3-inline">
                <Stepper
                  label="Workday starts"
                  value={a.hours.start}
                  onChange={(v) => set({ hours: { ...a.hours, start: v } })}
                  min={5}
                  max={a.hours.end - 3}
                />
                <i>to</i>
                <Stepper
                  label="Workday ends"
                  value={a.hours.end}
                  onChange={(v) => set({ hours: { ...a.hours, end: v } })}
                  min={a.hours.start + 3}
                  max={23.5}
                />
              </div>
            </div>
            <Toggle
              on={a.weekends}
              onChange={(v) => set({ weekends: v })}
              label="Plan personal tasks on days off"
              sub="Gym, errands and calls can use the free days"
            />
            {a.weekends ? (
              <div className="ob3-field ob3-reveal">
                <span>Days off</span>
                <div className="ob3-inline">
                  <Stepper
                    label="Day off starts"
                    value={a.daysOff.start}
                    onChange={(v) =>
                      set({ daysOff: { ...a.daysOff, start: v } })
                    }
                    min={6}
                    max={a.daysOff.end - 2}
                  />
                  <i>to</i>
                  <Stepper
                    label="Day off ends"
                    value={a.daysOff.end}
                    onChange={(v) => set({ daysOff: { ...a.daysOff, end: v } })}
                    min={a.daysOff.start + 2}
                    max={23.5}
                  />
                </div>
              </div>
            ) : null}
          </>
        )}
      </div>
    );
    foot = (
      <Bump k={a.workdays.length}>
        {a.workdays.length} workday{a.workdays.length === 1 ? "" : "s"}
        {justDay
          ? ""
          : ` · ${durH((a.hours.end - a.hours.start) * a.workdays.length)} of work time`}
      </Bump>
    );
  } else if (step === "account") {
    cta = null;
    const has = (id: string) => (providers ?? []).includes(id);
    body = (
      <div className="ob3-auth">
        <div className="ob3-save" aria-hidden="true">
          <span>
            <b>{first?.title ?? a.own[0]?.title ?? "Your week"}</b>
            <small>
              {first
                ? placeWords(first, !justDay || first.said)
                : `${a.areas.length} areas · ${a.workdays.length} workdays`}
            </small>
          </span>
        </div>
        {signupOpen ? (
          <AgeConfirm
            age={{ checked: ageChecked, setChecked: setAgeChecked }}
            missing={!!authErr}
            className="auth-age ob3-age"
          />
        ) : null}
        {has("apple") ? (
          <button
            type="button"
            className="ob3-sso apple"
            onClick={() => oauth("apple")}
            disabled={!!authBusy}
          >
            {authBusy === "apple" ? (
              <Spin3 />
            ) : (
              <svg
                viewBox="0 0 17 20"
                width="16"
                height="18"
                fill="currentColor"
                aria-hidden="true"
              >
                <path d="M14.1 10.6c0-2.6 2.1-3.8 2.2-3.9-1.2-1.8-3.1-2-3.7-2-1.6-.2-3.1.9-3.9.9-.8 0-2-.9-3.3-.9C3.7 4.8 2.1 5.8 1.2 7.3c-1.8 3.2-.5 7.9 1.3 10.4.9 1.2 1.9 2.6 3.2 2.6 1.3-.1 1.8-.8 3.3-.8 1.6 0 2 .8 3.4.8 1.4 0 2.3-1.3 3.1-2.5 1-1.4 1.4-2.8 1.4-2.9 0 0-2.8-1-2.8-4.3zM11.6 3c.7-.9 1.2-2 1.1-3.2-1 0-2.3.7-3 1.6-.7.8-1.2 2-1.1 3.1 1.1.1 2.3-.6 3-1.5z" />
              </svg>
            )}
            Continue with Apple
          </button>
        ) : null}
        {has("google") ? (
          <button
            type="button"
            className="ob3-sso"
            onClick={() => oauth("google")}
            disabled={!!authBusy}
          >
            {authBusy === "google" ? (
              <Spin3 />
            ) : (
              <BrandIcon id="google" size={18} />
            )}
            Continue with Google
          </button>
        ) : null}
        {signupOpen ? (
          emailOpen ? (
            <div className="ob3-mailcol ob3-reveal">
              <input
                autoFocus
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                aria-label="Email"
                autoComplete="email"
              />
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && okMail && password.length >= 8)
                    void emailSignUp();
                }}
                placeholder="Password, 8 characters or more"
                aria-label="Password"
                autoComplete="new-password"
              />
              <button
                type="button"
                className="ob3-sso"
                disabled={!okMail || password.length < 8 || !!authBusy}
                onClick={() => void emailSignUp()}
              >
                {authBusy === "email" ? <Spin3 /> : "Create account"}
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="ob3-sso"
              onClick={() => setEmailOpen(true)}
              disabled={!!authBusy}
            >
              <Glyph name="mail" size={18} />
              Continue with email
            </button>
          )
        ) : (
          <p className="ob3-note">
            New accounts are closed for now. If you already have one, sign in.
          </p>
        )}
        {authErr ? (
          <p className="ob3-err" role="alert">
            {authErr}
            {authErr === SIGN_IN_FAILED ? (
              <>
                {" "}
                <Link href="/auth/signin">Sign in</Link>
              </>
            ) : null}
          </p>
        ) : null}
      </div>
    );
  } else if (step === "verify") {
    cta = null;
    body =
      acct === "email" ? (
        <div className="ob3-verify ob3-wait">
          <div className="ob3-browser is-wait">
            <span className="ob3-browser-ic">
              <Spin3 />
            </span>
            <span>
              <b>Waiting for your link</b>
              <small>
                Open the email from Needt on any device. This page moves on when
                it’s confirmed.
              </small>
            </span>
          </div>
          <p className="ob3-note" role="status">
            {resent ? "Sent again. Check spam if it doesn’t show up." : null}
          </p>
          <span className="ob3-row2">
            <button
              type="button"
              className="ob3-link sm"
              onClick={() =>
                void resendVerification()
                  .then(() => setResent(true))
                  .catch(() =>
                    setAuthErr("Could not resend. Try again in a minute.")
                  )
              }
            >
              Send it again
            </button>
            <button
              type="button"
              className="ob3-link sm"
              onClick={() => goTo("account")}
            >
              Use another email
            </button>
          </span>
          {authErr ? (
            <p className="ob3-err" role="alert">
              {authErr}
            </p>
          ) : null}
        </div>
      ) : (
        <div className="ob3-verified">
          <span className="ob3-seal">
            <Check3 s={34} />
          </span>
          <p className="ob3-note">
            {acct === "apple"
              ? "Signed in with Apple"
              : "Signed in with Google"}
          </p>
        </div>
      );
  } else if (step === "opening") {
    cta = null;
    const r = commit.state === "ok" ? commit.r : null;
    const lines = r
      ? [
          "Saving your answers",
          `Writing ${r.tasks} task${r.tasks === 1 ? "" : "s"}`,
          giftOn ? `Gift on: Pro until ${longDate(giftEnd)}` : "Plan on",
          "Opening Home",
        ]
      : [];
    body = (
      <div className="ob3-open">
        <span className="ob3-open-mark">
          <Mark3 size={96} />
          <i />
          <i />
        </span>
        {commit.state === "err" ? (
          <>
            <p className="ob3-err" role="alert">
              {commit.msg}
            </p>
            <button
              type="button"
              className="ob3-link"
              onClick={() => setCommitTry((n) => n + 1)}
            >
              Try again
            </button>
          </>
        ) : (
          <ul>
            {lines.map((t, i) => (
              <li key={t} style={{ "--i": i } as never}>
                <Check3 />
                {t}
              </li>
            ))}
          </ul>
        )}
      </div>
    );
  }

  if (readFailed) {
    cta = null;
    alt = null;
    body = (
      <>
        <p className="ob3-err" role="alert">
          Could not read your saved answers.
        </p>
        <button
          type="button"
          className="ob3-link"
          onClick={() => readSaved(askAgain.current)}
        >
          Try again
        </button>
      </>
    );
  }

  function onCta() {
    if (step === "tasks") placeLine();
    else if (step === "week" && noIdea) goTo("tasks");
    else next();
  }

  const dark = DARK_STEPS.includes(step);
  const [title, sub] = H[step];
  return (
    <div
      className={`needt-v3 ${V3_FONT_CLASSES}`}
      data-theme="light"
      style={{ display: "contents" }}
    >
      <div className="ob3-host">
        <div
          className={cx3("ob3", "look-desk", dark ? "is-dark" : "is-light")}
          data-step={step}
        >
          <Ob3Sky dark={dark} />
          {signedIn.current && k >= STEPS3.indexOf("account") ? (
            <WarmApp />
          ) : null}
          <header className="ob3-top">
            <span className="ob3-brand">
              <Mark3 size={28} />
              <b>Needt</b>
            </span>
            <span className="ob3-prog">
              {ci >= 0 ? (
                <>
                  <span className="ob3-prog-bar">
                    <i
                      style={{
                        width: ((ci + 1) / COUNTED3.length) * 100 + "%",
                      }}
                    />
                  </span>
                  <small>
                    {ci + 1} of {COUNTED3.length}
                  </small>
                </>
              ) : null}
            </span>
            <nav className="ob3-phases" aria-label="Setup">
              {PHASES.map(([name, ids], pi) => {
                const at = ids.indexOf(step);
                const done =
                  PHASES.slice(pi + 1).some(([, l]) => l.includes(step)) ||
                  step === "opening";
                const fill = done ? 1 : at >= 0 ? (at + 1) / ids.length : 0;
                return (
                  <button
                    type="button"
                    key={name}
                    className={cx3(
                      "ob3-ph",
                      at >= 0 && "is-now",
                      done && "is-done"
                    )}
                    disabled={!done || step === "opening"}
                    onClick={() => done && goTo(ids[0])}
                  >
                    <span className="ob3-ph-t">
                      {done ? <Check3 s={11} /> : <em>{pi + 1}</em>}
                      {name}
                    </span>
                    <span className="ob3-ph-bar">
                      <i style={{ width: fill * 100 + "%" }} />
                    </span>
                  </button>
                );
              })}
            </nav>
            <span className="ob3-tools">
              {k === 0 && !signedIn.current ? (
                <Link className="ob3-link sm" href="/auth/signin">
                  Sign in
                </Link>
              ) : null}
            </span>
          </header>
          <main className="ob3-main" ref={mainRef}>
            <div
              key={step}
              className={cx3("ob3-stage", dir > 0 ? "fwd" : "bwd", "s-" + step)}
            >
              <Head text={title} />
              {sub ? <p className="ob3-sub">{sub}</p> : null}
              <div className="ob3-body">{body}</div>
            </div>
          </main>
          <footer className={cx3("ob3-foot", !cta && !alt && "is-empty")}>
            {foot ? <span className="ob3-foot-info">{foot}</span> : null}
            {k > 0 && !["opening", "verify"].includes(step) ? (
              <Button
                size="lg"
                className="ob3-back"
                onClick={back}
                aria-label="Back"
                icon={<BackGlyph />}
              >
                <span className="ob3-back-t">Back</span>
              </Button>
            ) : (
              <span className="ob3-back-sp" />
            )}
            <span className="ob3-foot-c">
              <span className="ob3-foot-row">
                {sec ? <span className="ob3-sec">{sec}</span> : null}
                {cta ? (
                  <Button
                    variant="primary"
                    size="lg"
                    className="ob3-cta"
                    onClick={onCta}
                    disabled={!canNext}
                  >
                    {cta}
                  </Button>
                ) : null}
              </span>
              {alt}
            </span>
            <span />
          </footer>
        </div>
      </div>
    </div>
  );
}

function BackGlyph() {
  return (
    <svg
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 4l-6 6 6 6" />
    </svg>
  );
}

const areaOfTask = (id: string) =>
  CATALOG_TASKS.find((t) => t.id === id)?.area ?? id;

/** "Today, 10:30 · 30 min", or the day alone. */
const placeWords = (p: OwnPlace, hour: boolean) => {
  const day = dayWords(p.date);
  const when = day[0].toUpperCase() + day.slice(1);
  return hour && p.time ? `${when}, ${p.time} · ${dur(p.minutes)}` : when;
};

const dayHead = (date: string) => {
  const words = dayWords(date);
  return (
    <h3>
      {words[0].toUpperCase() + words.slice(1)}{" "}
      <small>
        {new Date(`${date}T12:00:00`).toLocaleDateString("en-GB", {
          weekday: "short",
          day: "numeric",
          month: "short",
        })}
      </small>
    </h3>
  );
};

/** The day the person's own line landed on, with what stands around it. */
function OwnDay({
  place,
  plan,
  lunch,
  hour,
  onTime,
}: {
  place: OwnPlace;
  plan: WeekPlan;
  lunch: boolean;
  hour: boolean;
  onTime: (time: string) => void;
}) {
  const day = plan.days.find(
    (d) => d.n === Number(place.date.slice(8)) && d.mon === monthOf(place.date)
  );
  const around = hour
    ? [
        ...plan.events
          .filter((e) => e.day === day?.day)
          .map((e) => ({
            at: hhmm(e.start),
            title: e.title,
            length: dur((e.end - e.start) * 60),
          })),
        ...(lunch && plan.range.lo < 12 && plan.range.hi > 13
          ? [{ at: "12:00", title: "Lunch", length: "1 h" }]
          : []),
      ]
    : [];
  const mine = (
    <div
      key="own"
      className="ob3-li is-mine"
      style={{ "--cc": "var(--acc)" } as never}
    >
      {hour && place.time ? (
        <TimeField
          key={place.time}
          time={place.time}
          label={`Time of ${place.title}`}
          onTime={onTime}
        />
      ) : null}
      <i />
      <b>{place.title}</b>
      {hour ? <span className="dur">{dur(place.minutes)}</span> : null}
    </div>
  );
  const at = place.time ?? "";
  return (
    <div className="ob3-days">
      <section className="ob3-day" style={{ "--i": 0 } as never}>
        {dayHead(place.date)}
        <div className="ob3-daychips">
          {[
            ...around.filter((e) => e.at < at),
            null,
            ...around.filter((e) => e.at >= at),
          ].map((e) =>
            e ? (
              <div key={e.at + e.title} className="ob3-li ev">
                <small>{e.at}</small>
                <i />
                <b>{e.title}</b>
                <span className="dur">{e.length}</span>
              </div>
            ) : (
              mine
            )
          )}
        </div>
      </section>
    </div>
  );
}

/** Shows the hour as it is being typed, and passes it on once it is whole. */
function TimeField({
  time,
  label,
  onTime,
}: {
  time: string;
  label: string;
  onTime: (time: string) => void;
}) {
  const [value, setValue] = useState(time);
  const pass = useRef(onTime);
  pass.current = onTime;
  const waiting = useRef<string | null>(null);
  const hand = () => {
    if (waiting.current) pass.current(waiting.current);
    waiting.current = null;
  };
  useEffect(() => {
    waiting.current = value && value !== time ? value : null;
    if (!waiting.current) return;
    const t = setTimeout(hand, 700);
    return () => clearTimeout(t);
  }, [value, time]);
  /* "Looks good" pressed right after the change still takes it along. */
  useEffect(() => hand, []);
  return (
    <label className="ob3-time">
      <span>{value || time}</span>
      <input
        type="time"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        aria-label={label}
      />
    </label>
  );
}

const monthOf = (date: string) =>
  new Date(`${date}T12:00:00`).toLocaleDateString("en", { month: "short" });

/** Ready-made tasks, said to be examples until the person takes one. */
function Examples({
  plan,
  examples,
  onTap,
}: {
  plan: WeekPlan;
  examples: readonly string[];
  onTap: (id: string) => void;
}) {
  return (
    <div className="ob3-days">
      {plan.days
        .filter((d) => plan.placed.some((p) => p.day === d.day))
        .map((d, i) => (
          <section
            key={d.day}
            className="ob3-day"
            style={{ "--i": i } as never}
          >
            <h3>
              {d.long}{" "}
              <small>
                {d.n} {d.mon}
              </small>
            </h3>
            <div className="ob3-daychips">
              {plan.placed
                .filter((p) => p.day === d.day)
                .map((p) => (
                  <button
                    type="button"
                    key={p.key}
                    className="ob3-li"
                    style={{ "--cc": areaById(p.area)?.color } as never}
                    aria-pressed={!examples.includes(p.id)}
                    onClick={() => onTap(p.id)}
                  >
                    <small>{hhmm(p.start)}</small>
                    <i />
                    <b>{p.title}</b>
                    <em className="ob3-eg">
                      {examples.includes(p.id) ? "Example" : "Yours"}
                    </em>
                    <span className="dur">{dur(p.minutes)}</span>
                  </button>
                ))}
            </div>
          </section>
        ))}
    </div>
  );
}
