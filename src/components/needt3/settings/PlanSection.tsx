"use client";

import { useState } from "react";

import { FiCheck, FiChevronRight } from "react-icons/fi";

import { failedPaymentMessage } from "@/lib/creem/failed-payment";
import { newDate } from "@/lib/date-utils";
import { isAppleStoreAvailable } from "@/lib/native-store";
import { whenCharged } from "@/lib/needt3/charge-words";
import {
  type CheckoutChoice,
  openBillingPortal,
  startCheckout,
  startTrial,
} from "@/lib/needt3/hooks/account";
import { useApplePlanRows } from "@/lib/needt3/hooks/apple-iap";
import { type V3Plan, usePlan } from "@/lib/needt3/hooks/plan";
import { useProTrial } from "@/lib/needt3/hooks/pro-trial";
import { offersTrial } from "@/lib/needt3/paywall";
import { lifetimeLeftLine, priceStrings } from "@/lib/needt3/pricing";
import { notify } from "@/lib/notifications";
import { useStoreDistribution } from "@/lib/use-store-distribution";

import { WithdrawalWaiver } from "../paywall/WithdrawalWaiver";
import { StudentGroup } from "./StudentGroup";
import { YearlySwitch } from "./YearlySwitch";
import {
  isPro,
  planInfo,
  renewsText,
  storePlanLine,
  trialBarPct,
} from "./derive";
import { ProPill, SBtn, SGroup, SRow } from "./kit";
import { showsStudentPrices } from "./student-derive";

/** What Pro unlocks (paywall.jsx `PRO_FEATURES`); each is marked PRO where it lives. */
export const PRO_FEATURES: readonly (readonly [string, string])[] = [
  ["Plan my day", "Needt places what has no time yet into your free hours"],
  ["Week load", "Each day's plan against your working hours"],
  ["Document themes", "All Styles and backdrops for your pages"],
  [
    "Time theme and accents",
    "The theme that follows the sun, every accent colour",
  ],
  ["Unlimited moodboards", "As many boards as you like, and Pinterest"],
];

/**
 * What to say while Creem could not collect a payment (the old billing
 * screen's alert, word for word). Shared with the phone's Plan page.
 */
export function failedPaymentLine(
  b: Pick<V3Plan, "plan" | "currentPeriodEnd">
) {
  return failedPaymentMessage({
    effectivePlan: b.plan === "PRO" || b.plan === "LIFETIME" ? b.plan : "FREE",
    currentPeriodEnd: b.currentPeriodEnd,
  });
}

/**
 * Plan & billing. Prices, the trial length and the lifetime cap come from
 * `NEEDT_PRICING` through `priceStrings()`; "N of 300 left" would come from
 * the server, which sends only whether Lifetime is still open
 * (`lifetimeAvailable`), so the line shows the cap, never a count.
 * //todo: the seats-left count (`LifetimeHold`) on `GET /api/billing`.
 *
 * Checkout is `POST /api/billing/checkout`. While the Creem review blocks
 * it the server answers "Billing is not configured." and the buttons say so.
 * The 14-day trial is granted when the email is confirmed
 * (trial-service.ts); a Free account that has not had one (`trialEligible`)
 * gets "Start 14-day free trial" here and in the Pro sheet, which calls
 * `POST /api/billing/trial`. Invoices open the Creem portal.
 */
export function PlanSection() {
  const store = useStoreDistribution();
  return store ? <StorePlanSection /> : <PurchasePlanSection />;
}

/**
 * The plan in a store build (iOS app, Mac App Store): the current plan and
 * its renewal state, read-only. No price, no plan to pick, no checkout, no
 * trial button, no billing portal, no student price: Pro is bought on the
 * account elsewhere (App Store Review Guidelines 3.1.1 and 3.1.3(f)).
 */
function StorePlanSection() {
  const plan = usePlan();
  const b = plan.data;
  const kind = b?.kind ?? "free";
  const info = planInfo(kind);
  const pro = isPro(kind);
  const days = priceStrings().trialDays;
  return (
    <>
      <SGroup>
        <div className="settings-plan-card" data-settings-plan-card={kind}>
          <span className="settings-row-12">
            <span className="settings-stack-6">
              <span className="settings-text-7">Your plan · {info.name}</span>
              <span className="settings-text-8">
                {storePlanLine(kind, b, newDate())}
              </span>
            </span>
          </span>
          {kind === "trial" ? (
            <span className="settings-row-13">
              <span>
                <b className="settings-b">{b?.trialDaysLeft ?? 0}</b> of{" "}
                <b className="settings-b">{days}</b> trial days left
              </span>
              <span className="settings-span-7">
                <span
                  className="settings-bar"
                  style={{
                    width: `${trialBarPct(b?.trialDaysLeft ?? null, days)}%`,
                  }}
                />
              </span>
            </span>
          ) : null}
        </div>
      </SGroup>
      <SGroup
        title={pro ? "Included in your plan" : "What Pro includes"}
        hint={
          pro
            ? "Everything marked PRO across Needt."
            : "Each one is marked PRO where it lives."
        }
      >
        {PRO_FEATURES.map(([title, desc]) => (
          <SRow
            key={title}
            title={
              <span className="settings-pro-title">
                {title}
                <ProPill locked={!pro} feature={title} />
              </span>
            }
            desc={desc}
          >
            {pro ? (
              <span className="settings-pro-on">
                <FiCheck size={13} aria-hidden />
                Included
              </span>
            ) : null}
          </SRow>
        ))}
      </SGroup>
      {isAppleStoreAvailable() ? <AppleGroup source={b?.source} /> : null}
    </>
  );
}

/** Restore purchases and Manage in App Store; only where the NeedtStore plugin is. */
function AppleGroup({ source }: { source: V3Plan["source"] }) {
  const apple = useApplePlanRows(source);
  if (!apple.canRestore && !apple.canManage) return null;
  return (
    <SGroup title="App Store">
      {apple.canRestore ? (
        <SRow
          title="Restore purchases"
          desc="Apply a purchase made with this Apple ID."
        >
          <SBtn disabled={apple.restoring} onClick={apple.restore}>
            {apple.restoring ? "Restoring…" : "Restore"}
          </SBtn>
        </SRow>
      ) : null}
      {apple.canManage ? (
        <SRow
          title="Manage in App Store"
          desc="Change or cancel your subscription."
        >
          <SBtn onClick={apple.manage}>Manage</SBtn>
        </SRow>
      ) : null}
    </SGroup>
  );
}

function PurchasePlanSection() {
  const plan = usePlan();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [waiver, setWaiver] = useState(false);
  const [nudge, setNudge] = useState(0);
  const b = plan.data;
  const kind = b?.kind ?? "free";
  const info = planInfo(kind);
  const pro = isPro(kind);
  const closed = b ? !b.configured : false;
  const paymentFailed = b?.paymentFailed ?? false;
  /* A verified student sees the price checkout will charge. */
  const P = priceStrings(undefined, { student: showsStudentPrices(b) });
  /* The price buttons below go straight to checkout. */
  const charged = whenCharged(useProTrial(!pro || kind === "trial"));

  const buy = async (id: string, choice: CheckoutChoice) => {
    if (!waiver) {
      setNudge((n) => n + 1);
      return;
    }
    setBusy(id);
    setError(null);
    const r = await startCheckout(choice, true);
    if (!r.ok) setError(r.error);
    setBusy(null);
  };
  const trial = async () => {
    setBusy("trial");
    setError(null);
    const r = await startTrial();
    if (r.ok) {
      await plan.refetch();
      notify.success(`Your ${P.trialDays}-day Pro trial has started`, {
        description: "No card needed.",
      });
    } else {
      setError(r.error);
      void plan.refetch();
    }
    setBusy(null);
  };
  const portal = async () => {
    setBusy("portal");
    const r = await openBillingPortal();
    if (!r.ok) notify.error(r.error);
    setBusy(null);
  };

  const chips: readonly {
    id: string;
    name: string;
    price: string;
    sub: string;
    save?: boolean;
    choice: CheckoutChoice;
    hidden?: boolean;
  }[] = [
    {
      id: "monthly",
      name: "Pro Monthly",
      price: `${P.monthly} / month`,
      sub: "Cancel any time",
      choice: { plan: "pro", interval: "month" },
    },
    {
      id: "annual",
      name: "Pro Yearly",
      price: `${P.yearly} / year`,
      sub: `${P.yearlyPerMonth}/mo · Save ${P.saveAmount}`,
      save: true,
      choice: { plan: "pro", interval: "year" },
    },
    {
      id: "lifetime",
      name: "Lifetime",
      price: `${P.lifetime} one-time`,
      sub: lifetimeLeftLine(null, P.lifetimeCap),
      choice: { plan: "lifetime" },
      hidden: b ? !b.lifetimeAvailable : false,
    },
  ];

  return (
    <>
      <SGroup>
        <div className="settings-plan-card" data-settings-plan-card={kind}>
          <span className="settings-row-12">
            <span className="settings-stack-6">
              <span className="settings-text-7">Your plan · {info.name}</span>
              <span className="settings-text-8">
                {kind === "free"
                  ? `${offersTrial(b) ? P.trialShort : P.plansShort}.`
                  : kind === "trial"
                    ? `${b?.trialDaysLeft ?? 0} days left of your trial`
                    : kind === "lifetime"
                      ? "Pro for good."
                      : [
                          kind === "yearly"
                            ? `${P.yearly} / year (${P.yearlyPerMonth}/mo)`
                            : `${P.monthly} / month`,
                          renewsText(
                            b?.currentPeriodEnd,
                            newDate(),
                            b?.cancelAtPeriodEnd === true
                          ),
                        ]
                          .filter(Boolean)
                          .join(" · ")}
              </span>
            </span>
            {kind === "lifetime" ? (
              <span className="settings-text-9">{P.lifetime} · paid once</span>
            ) : null}
          </span>
          {!pro || kind === "trial" ? (
            <WithdrawalWaiver
              checked={waiver}
              onChange={setWaiver}
              nudge={nudge}
              product="my plan"
              className="auth-age pw-waiver"
            />
          ) : null}
          {!pro || kind === "trial" ? (
            <span className="settings-grid-2">
              {chips
                .filter((c) => !c.hidden)
                .map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    className="base-stack settings-price"
                    data-settings-price={c.id}
                    disabled={busy !== null}
                    onClick={() => void buy(c.id, c.choice)}
                  >
                    <span className="settings-text-10">{c.name}</span>
                    <span className="settings-text-11">{c.price}</span>
                    <span
                      className={
                        "settings-text-12" + (c.save ? " is-save" : "")
                      }
                    >
                      {c.sub}
                    </span>
                  </button>
                ))}
            </span>
          ) : null}
          {kind === "trial" ? (
            <span className="settings-row-13">
              <span>
                <b className="settings-b">{b?.trialDaysLeft ?? 0}</b> of{" "}
                <b className="settings-b">{P.trialDays}</b> trial days left
              </span>
              <span className="settings-span-7">
                <span
                  className="settings-bar"
                  style={{
                    width: `${trialBarPct(b?.trialDaysLeft ?? null, P.trialDays)}%`,
                  }}
                />
              </span>
            </span>
          ) : kind === "lifetime" ? (
            <span className="settings-span-8">
              You&apos;re one of the first {P.lifetimeCap}. Every Pro feature,
              now and later — no renewals.
            </span>
          ) : kind === "yearly" ? (
            <span className="settings-span-8">
              You save {P.saveAmount} a year against monthly.
            </span>
          ) : kind === "monthly" && !b?.yearlySwitch ? (
            <span className="settings-span-8">
              Switch to yearly and pay {P.yearlyPerMonth}/mo — save{" "}
              {P.saveAmount} a year.
            </span>
          ) : null}
          <YearlySwitch />
          {kind === "free" && b?.trialEligible ? (
            <span
              className="settings-grid-3 is-one"
              data-settings-start-trial=""
            >
              <SBtn disabled={busy !== null} onClick={() => void trial()}>
                {busy === "trial" ? "Starting your trial…" : P.trialCta}
              </SBtn>
            </span>
          ) : null}
          {!pro || kind === "trial" ? (
            <span className="settings-trial-terms" data-settings-renewal-terms>
              {[P.renewalAll, charged].filter(Boolean).join(" ")}
            </span>
          ) : null}
          {offersTrial(b) || kind === "trial" ? (
            <span className="settings-trial-terms" data-settings-trial-terms>
              {P.trialTerms}
            </span>
          ) : null}
          {closed && !pro ? (
            <span className="base-meta" role="status">
              Checkout is not open yet. Plans will be available here as soon as
              billing is switched on.
            </span>
          ) : null}
          {paymentFailed && b ? (
            <span
              className="base-meta"
              role="alert"
              data-settings-payment-failed
              style={{ color: "var(--destructive)" }}
            >
              {failedPaymentLine(b)}
            </span>
          ) : null}
          {error ? (
            <span
              className="base-meta"
              role="alert"
              style={{ color: "var(--destructive)" }}
            >
              {error}
            </span>
          ) : null}
          {b?.canManageBilling ? (
            <span className="settings-grid-3 is-one">
              <SBtn disabled={busy === "portal"} onClick={() => void portal()}>
                {paymentFailed
                  ? "Manage billing"
                  : "Manage or cancel subscription"}
              </SBtn>
            </span>
          ) : null}
          {b?.alsoBilledBy ? (
            <span className="base-meta" data-settings-apple-conflict="">
              Your App Store subscription is still billing as well. Cancel it in
              the App Store.
            </span>
          ) : null}
          {b?.manageUrl || b?.alsoBilledBy ? (
            <span className="settings-grid-3 is-one">
              <SBtn
                onClick={() =>
                  window.open(
                    b.manageUrl ?? b.alsoBilledBy?.manageUrl ?? "",
                    "_blank",
                    "noopener"
                  )
                }
              >
                Manage in App Store
              </SBtn>
            </span>
          ) : null}
          {P.student && (!pro || kind === "trial") ? (
            <span className="base-meta" data-settings-student-prices="">
              {P.studentLine}. Lifetime is not discounted.
            </span>
          ) : null}
          <span className="base-meta">{P.footnote}</span>
        </div>
      </SGroup>
      <StudentGroup plan={b} refetch={plan.refetch} />
      <SGroup
        title={pro ? "Included in your plan" : "What Pro unlocks"}
        hint={
          pro
            ? "Everything marked PRO across Needt."
            : offersTrial(b)
              ? `Each one is marked PRO where it lives. Try them all free for ${P.trialDays} days.`
              : `Each one is marked PRO where it lives. ${P.plansShort}.`
        }
      >
        {PRO_FEATURES.map(([title, desc]) => (
          <SRow
            key={title}
            title={
              <span className="settings-pro-title">
                {title}
                <ProPill locked={!pro} feature={title} />
              </span>
            }
            desc={desc}
          >
            {pro ? (
              <span className="settings-pro-on">
                <FiCheck size={13} aria-hidden />
                Included
              </span>
            ) : (
              <FiChevronRight size={14} aria-hidden />
            )}
          </SRow>
        ))}
      </SGroup>
    </>
  );
}
