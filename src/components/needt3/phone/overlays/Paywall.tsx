"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import { useQueryClient } from "@tanstack/react-query";
import { LuCircleAlert, LuCloudOff } from "react-icons/lu";

import { startTrial } from "@/lib/needt3/hooks/account";
import { ApiError, sendJson } from "@/lib/needt3/hooks/core";
import { usePlan } from "@/lib/needt3/hooks/plan";
import { useProTrial } from "@/lib/needt3/hooks/pro-trial";
import {
  keepProCopy,
  keepProItems,
  paywallNeedsWaiver,
} from "@/lib/needt3/paywall";
import { priceStrings } from "@/lib/needt3/pricing";
import { qk } from "@/lib/needt3/query-keys";
import { showsStudentPrices } from "@/lib/needt3/student-prices";
import { notify } from "@/lib/notifications";
import { useStoreDistribution } from "@/lib/use-store-distribution";

import { KeepProCard } from "../../paywall/KeepProCard";
import { WithdrawalWaiver } from "../../paywall/WithdrawalWaiver";
import { PkButton, PkSheet } from "../kit";
import { PkStoreProSheet } from "./StoreProSheet";
import {
  type PwPick,
  checkoutBody,
  pickOf,
  pwDisabled,
  pwView,
} from "./paywallModel";
import { pkPaywall, pwScene, pwStatus } from "./strings";

/* The list comes from PLAN_LIMITS, the numbers the server enforces. */
const ITEMS = keepProItems();

/* The app's ordinary sheet (PkSheet, its own body scroll and drag) around the
   card the desktop dialog wears. */

function subscribeOnline(cb: () => void) {
  window.addEventListener("online", cb);
  window.addEventListener("offline", cb);
  return () => {
    window.removeEventListener("online", cb);
    window.removeEventListener("offline", cb);
  };
}
const useOnline = () =>
  useSyncExternalStore(
    subscribeOnline,
    () => navigator.onLine,
    () => true
  );

interface CheckoutError {
  /** The server's own words, or the transport failure's. */
  text: string | null;
}

/**
 * `POST /api/billing/checkout` → `{ url }`, then the browser goes there. While
 * billing is not configured the server answers 503 "Billing is not
 * configured."; that sentence is shown as it is.
 */
function useCheckout() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<CheckoutError | null>(null);
  const start = useCallback(async (pick: PwPick) => {
    setBusy(true);
    setError(null);
    try {
      const res = await sendJson<{ url?: string }>(
        "/api/billing/checkout",
        "POST",
        { ...checkoutBody(pick), withdrawalWaiver: true }
      );
      if (!res?.url) throw new Error("No checkout address.");
      window.location.assign(res.url);
    } catch (e) {
      setError({ text: e instanceof ApiError ? e.message : null });
    } finally {
      setBusy(false);
    }
  }, []);
  /* "Start 14-day free trial": no card, no payment. The server's own sentence
     is shown when it refuses. */
  const trial = useCallback(async (): Promise<boolean> => {
    setBusy(true);
    setError(null);
    const started = await startTrial();
    if (!started.ok) setError({ text: started.error });
    setBusy(false);
    return started.ok;
  }, []);
  const clear = useCallback(() => setError(null), []);
  return { busy, error, start, trial, clear };
}

function Status({
  offline,
  error,
  onRetry,
  retrying,
}: {
  offline: boolean;
  error: CheckoutError | null;
  onRetry: () => void;
  retrying: boolean;
}) {
  if (offline)
    return (
      <div className="pw-state is-offline" role="status" data-pw-offline="">
        <LuCloudOff size={14} />
        <span>{pwStatus.youre_offline_checkout_needs_a_connectio}</span>
      </div>
    );
  if (!error) return null;
  return (
    <div className="pw-state is-error" role="alert" data-pw-error="">
      <LuCircleAlert size={14} />
      <span className="pw-state-t">
        {error.text ? (
          <b>{error.text}</b>
        ) : (
          <>
            <b>{pwStatus.checkout_couldnt_start}</b>{" "}
            {pwStatus.check_your_connection_and_try_again_you_}
          </>
        )}
      </span>
      {error.text ? null : (
        <PkButton
          kind="chip"
          className="pw-state-btn"
          data-pw-retry=""
          disabled={retrying}
          onClick={onRetry}
          icon={
            retrying ? (
              <span className="pw-spin" aria-hidden="true" />
            ) : undefined
          }
        >
          {retrying ? pwStatus.retrying : pwStatus.retry}
        </PkButton>
      )}
    </div>
  );
}

export interface PkPaywallProps {
  open: boolean;
  onClose: () => void;
  /** The locked feature that asked ("Accent colours"): one line names it. */
  feature?: string | null;
  /** Which card starts picked. */
  cycle?: string | null;
}

/**
 * In a store build (iOS app) the sheet is one sentence and Close: the
 * purchase sheet below, with its prices, checkout call and trial step, is not
 * mounted at all.
 */
export function PkPaywall(props: PkPaywallProps) {
  const store = useStoreDistribution();
  if (store)
    return <PkStoreProSheet open={props.open} onClose={props.onClose} />;
  return <PkPurchasePaywall {...props} />;
}

function PkPurchasePaywall({ open, onClose, feature, cycle }: PkPaywallProps) {
  const plan = usePlan().data;
  const student = showsStudentPrices(plan);
  const p = useMemo(() => priceStrings(undefined, { student }), [student]);
  const online = useOnline();
  const checkout = useCheckout();
  const qc = useQueryClient();
  const [picked, setPicked] = useState<PwPick>(pickOf(cycle));
  const lastPro = useRef<"monthly" | "annual">(
    picked === "monthly" ? "monthly" : "annual"
  );
  if (picked !== "lifetime") lastPro.current = picked;
  const pick: PwPick = picked;
  const cyc = lastPro.current;
  const offline = !online;
  /* The label, the sub line, "blocked" and the lifetime counter are the
     desktop paywall's: `paywallCta(pick, plan)` and the server's count. */
  const trialDays = useProTrial(open);
  const view = pwView(pick, plan, p.lifetimeCap, trialDays);
  const cta = view.cta;
  /* Terms 5.5: unticked on every open; checkout stays off until it is ticked. */
  const [waiver, setWaiver] = useState(false);
  const [nudge, setNudge] = useState(0);
  const needsWaiver = paywallNeedsWaiver(cta);
  const off = pwDisabled(view, { online, busy: checkout.busy });

  // A fresh open starts from the cycle asked for, with no stale error.
  const { clear } = checkout;
  useEffect(() => {
    if (!open) return;
    setPicked(pickOf(cycle));
    setWaiver(false);
    setNudge(0);
    clear();
  }, [open, cycle, clear]);

  const go = () => {
    if (off) return;
    if (needsWaiver && !waiver) {
      setNudge((n) => n + 1);
      return;
    }
    if (cta.action === "trial") {
      void checkout.trial().then(async (started) => {
        // Read the plan again either way: a refusal means it is not offered.
        await qc.invalidateQueries({ queryKey: qk.plan() });
        if (!started) return;
        notify.success(`Your ${p.trialDays}-day Pro trial has started`, {
          description: "No card needed.",
        });
        onClose();
      });
      return;
    }
    void checkout.start(pick);
  };

  const status = (
    <Status
      offline={offline}
      error={checkout.error}
      onRetry={go}
      retrying={checkout.busy}
    />
  );
  const copy = keepProCopy(plan, feature ?? null);

  return (
    <PkSheet
      open={open}
      onClose={onClose}
      detents={[0.95]}
      label={pkPaywall.needt_pro}
      className="pov-pro"
      bodyClass="pov-pro-body"
    >
      <div data-pov-paywall="" data-pw-open={open ? "1" : "0"}>
        <KeepProCard
          phone
          title={copy.title}
          line={copy.line}
          feature={feature ?? null}
          pick={pick}
          onPick={setPicked}
          cycle={cyc}
          prices={p}
          lifetimeLeft={plan?.lifetimeLeft}
          lifetimeOpen={plan ? plan.lifetimeAvailable !== false : true}
          items={ITEMS}
          status={status}
          waiver={
            needsWaiver ? (
              <WithdrawalWaiver
                checked={waiver}
                onChange={setWaiver}
                nudge={nudge}
                product={pick === "lifetime" ? "Lifetime" : "Pro"}
                className="auth-age kp-waiver"
              />
            ) : null
          }
          cta={{
            label: checkout.busy
              ? cta.action === "trial"
                ? "Starting your trial…"
                : "Opening checkout…"
              : cta.label,
            disabled: off,
            onClick: go,
            sub: cta.blocked ?? cta.sub,
            terms: cta.terms && cta.blocked === null ? cta.terms : null,
          }}
          onClose={onClose}
          closeLabel={pwScene.close}
        />
      </div>
    </PkSheet>
  );
}
