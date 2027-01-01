import { NextRequest, NextResponse } from "next/server";

import { SubscriptionPlan, SubscriptionStatus } from "@prisma/client";
import { z } from "zod";

import { APPLE_MANAGE_SUBSCRIPTIONS_URL } from "@/lib/apple-iap/config";
import { billingSource } from "@/lib/apple-iap/entitlement";
import { grantsAccess } from "@/lib/apple-iap/state";
import { authenticateRequest } from "@/lib/auth/api-auth";
import { WITHDRAWAL_WAIVER_REQUIRED_MESSAGE } from "@/lib/billing/withdrawal-waiver";
import {
  earlierCheckout,
  rememberCheckout,
} from "@/lib/creem/checkout-attempts";
import { getCreemClient } from "@/lib/creem/client";
import {
  BillingCheckoutSelection,
  getCreemProductId,
  isCreemConfigured,
} from "@/lib/creem/config";
import {
  attachLifetimeCheckout,
  reserveLifetimeCheckout,
} from "@/lib/creem/lifetime-cap";
import { proTrialDays } from "@/lib/creem/product-trial";
import { newDate } from "@/lib/date-utils";
import { isFeatureEnabled } from "@/lib/feature-flags";
import {
  BILLING_CHECKOUT,
  ONBOARDING_FREE_EXIT,
} from "@/lib/feature-flags-keys";
import { LEGAL_EFFECTIVE_DATE } from "@/lib/legal/operator";
import { logger } from "@/lib/logger";
import { prisma } from "@/lib/prisma";
import { publicAppUrl } from "@/lib/public-url";
import { refuseSandbox } from "@/lib/sandbox/guard";
import {
  accountRule,
  enforceRateLimits,
  ipRule,
} from "@/lib/security/rate-limit";
import { studentDiscountForCheckout } from "@/lib/students/student-service";

const LOG_SOURCE = "CreemCheckoutAPI";
const CREATE_TIMEOUT_MS = 15_000;

/** `from: "onboarding"` returns the buyer to the onboarding's last screen. */
const fromSchema = z.literal("onboarding").optional();

/**
 * Terms 5.5: the buyer's acknowledgement that Needt starts now and the 14-day
 * withdrawal right ends once it has. Checked after the plan is valid, so a
 * wrong plan still says so; see `withdrawal-waiver.ts`.
 */
const waiverSchema = z.boolean().optional();

const checkoutSchema = z.discriminatedUnion("plan", [
  z.object({
    plan: z.literal("pro"),
    interval: z.enum(["month", "year"]),
    from: fromSchema,
    withdrawalWaiver: waiverSchema,
  }),
  z.object({
    plan: z.literal("lifetime"),
    from: fromSchema,
    withdrawalWaiver: waiverSchema,
  }),
]);

/**
 * Whether checkout can open for this account right now (keys set and the
 * billing flag on). The onboarding's card step asks before it offers a card,
 * so a closed checkout reads as "opens soon", not as an error. It also says
 * how long Creem's own trial is on each Pro product, so the step can state
 * what is charged today.
 */
export async function GET(request: NextRequest) {
  const auth = await authenticateRequest(request, LOG_SOURCE);
  if ("response" in auth) return auth.response;
  const available =
    isCreemConfigured() &&
    (await isFeatureEnabled(BILLING_CHECKOUT, auth.userId));
  /* How the plans screen draws its free way on; unreadable is off. */
  const freeExit = await isFeatureEnabled(
    ONBOARDING_FREE_EXIT,
    auth.userId
  ).catch(() => false);
  return NextResponse.json({
    available,
    ...(available ? { trialDays: await proTrialDays() } : {}),
    ...(freeExit ? { freeExit } : {}),
  });
}

function checkoutRequestId(
  userId: string,
  selection: BillingCheckoutSelection,
  date = newDate()
) {
  const interval = selection.plan === "pro" ? selection.interval : "once";
  return `needt-${userId}-${selection.plan}-${interval}-${date
    .toISOString()
    .slice(0, 16)}`;
}

export async function POST(request: NextRequest) {
  const auth = await authenticateRequest(request, LOG_SOURCE);
  if ("response" in auth) return auth.response;
  const locked = await refuseSandbox(auth.userId, "billing");
  if (locked) return locked;

  const limited = await enforceRateLimits(
    [
      ipRule(request, "billing-checkout:ip", 10, 60 * 60),
      accountRule(auth.userId, "billing-checkout:account", 5, 60 * 60),
    ],
    { route: "/api/billing/checkout", userId: auth.userId }
  );
  if (limited) return limited;

  if (!isCreemConfigured()) {
    return NextResponse.json(
      { error: "Billing is not configured." },
      { status: 503 }
    );
  }

  // Payments stay closed until the owner turns the flag on (legal pages
  // published, payment provider review passed), whatever screen asks.
  if (!(await isFeatureEnabled(BILLING_CHECKOUT, auth.userId))) {
    return NextResponse.json(
      { error: "Checkout opens soon." },
      { status: 503 }
    );
  }

  const parsed = checkoutSchema.safeParse(
    await request.json().catch(() => null)
  );
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid billing plan selection." },
      { status: 400 }
    );
  }

  if (parsed.data.withdrawalWaiver !== true) {
    return NextResponse.json(
      { error: WITHDRAWAL_WAIVER_REQUIRED_MESSAGE },
      { status: 400 }
    );
  }

  try {
    const selection = parsed.data as BillingCheckoutSelection;
    const productId = getCreemProductId(selection);
    if (!productId) {
      return NextResponse.json(
        { error: "This billing option is not configured." },
        { status: 503 }
      );
    }

    const user = await prisma.user.findUnique({
      where: { id: auth.userId },
      select: { email: true, emailVerified: true, name: true },
    });
    if (!user?.email || !user.emailVerified) {
      return NextResponse.json(
        { error: "A verified account email is required for checkout." },
        { status: 400 }
      );
    }

    // An account that already pays must not be sent to Creem again: the
    // webhook would drop the second purchase (lifetime_preserved or
    // subscription_identity_mismatch) and the customer would be charged for
    // nothing. Pro to Lifetime is the one allowed upgrade.
    const current = await prisma.subscription.findUnique({
      where: { userId: auth.userId },
      select: {
        plan: true,
        status: true,
        currentPeriodEnd: true,
        provider: true,
        creemCustomerId: true,
        creemSubscriptionId: true,
      },
    });
    // One seller at a time: a live App Store plan is changed or cancelled in
    // the App Store, and a Creem purchase on top would bill twice.
    if (
      current &&
      billingSource(current) === "apple" &&
      grantsAccess(current)
    ) {
      return NextResponse.json(
        {
          error: "This plan was bought in the App Store. Manage it there.",
          code: "APPLE_ACTIVE",
          manageUrl: APPLE_MANAGE_SUBSCRIPTIONS_URL,
        },
        { status: 409 }
      );
    }
    if (current?.plan === SubscriptionPlan.LIFETIME) {
      return NextResponse.json(
        {
          error: "Lifetime is already active on this account.",
          code: "ALREADY_LIFETIME",
        },
        { status: 409 }
      );
    }
    if (
      selection.plan === "pro" &&
      current?.plan === SubscriptionPlan.PRO &&
      // A canceled subscription may be replaced by a new one; a live or
      // dunning one is protected from a second subscription id by the webhook.
      (
        [
          SubscriptionStatus.ACTIVE,
          SubscriptionStatus.PAST_DUE,
          SubscriptionStatus.PAYMENT_FAILED,
        ] as SubscriptionStatus[]
      ).includes(current.status)
    ) {
      return NextResponse.json(
        {
          error: "Pro is already active on this account.",
          code: "ALREADY_PRO",
        },
        { status: 409 }
      );
    }

    // Paid, but the webhook has not landed: the checks above cannot see it
    // yet, only Creem can. A closed, unpaid checkout passes straight through.
    const earlier = await earlierCheckout(auth.userId, productId);
    if (earlier?.outcome === "paid") {
      return NextResponse.json(
        {
          error:
            "Your payment went through. Your plan will show up shortly. If it doesn't, write to hello@needt.app.",
          code: "PAYMENT_RECEIVED",
        },
        { status: 409 }
      );
    }
    if (earlier?.outcome === "processing") {
      if (earlier.checkoutUrl) {
        return NextResponse.json({ url: earlier.checkoutUrl });
      }
      return NextResponse.json(
        {
          error:
            "A payment is still being processed. If it doesn't finish, write to hello@needt.app.",
          code: "PAYMENT_PROCESSING",
        },
        { status: 409 }
      );
    }
    // Nothing is sold while a payment may exist that Creem cannot report.
    if (earlier?.outcome === "unchecked") {
      return NextResponse.json(
        {
          error:
            "We couldn't check your last checkout. Try again, or write to hello@needt.app.",
          code: "CHECKOUT_UNCHECKED",
        },
        { status: 502 }
      );
    }

    // The acknowledgement is recorded before anything is reserved or created:
    // when, and the Terms version it was shown against.
    const waiverAt = newDate();
    await prisma.user.update({
      where: { id: auth.userId },
      data: {
        withdrawalWaiverAt: waiverAt,
        withdrawalWaiverTermsVersion: LEGAL_EFFECTIVE_DATE,
      },
    });

    const appUrl =
      process.env.NEXT_PUBLIC_APP_URL?.trim() ||
      process.env.NEXTAUTH_URL?.trim() ||
      publicAppUrl("/", request).origin;
    const onboarding = parsed.data.from === "onboarding";
    const successUrl = new URL(onboarding ? "/start" : "/settings", appUrl);
    successUrl.searchParams.set("billing", "success");
    if (onboarding) successUrl.searchParams.set("step", "opening");
    else successUrl.hash = "billing";

    const lifetimeReservation =
      selection.plan === "lifetime"
        ? await reserveLifetimeCheckout(auth.userId)
        : null;
    if (lifetimeReservation?.outcome === "closed") {
      return NextResponse.json(
        { error: "Lifetime is closed.", code: "LIFETIME_CLOSED" },
        { status: 409 }
      );
    }
    if (lifetimeReservation?.outcome === "already_owned") {
      return NextResponse.json(
        { error: "Lifetime is already active on this account." },
        { status: 409 }
      );
    }
    if (lifetimeReservation?.reservation.checkoutUrl) {
      const { creemCheckoutId, checkoutUrl } = lifetimeReservation.reservation;
      // The worker may have opened this one, so it can be new to the list.
      if (creemCheckoutId) {
        await rememberCheckout(auth.userId, {
          id: creemCheckoutId,
          checkoutUrl,
        });
      }
      return NextResponse.json({ url: checkoutUrl });
    }

    // A verified student (or a confirmed university sign-in address) gets
    // the student code on Pro monthly and yearly; Lifetime never does.
    const discountCode = await studentDiscountForCheckout(
      auth.userId,
      selection
    );

    // Giving up cannot sell twice: the URL only ever leaves in our answer, so
    // a checkout Creem still opens after this is one nobody can reach.
    const checkout = await getCreemClient().checkouts.create(
      {
        productId,
        ...(discountCode ? { discountCode } : {}),
        requestId:
          lifetimeReservation?.reservation.requestId ??
          checkoutRequestId(auth.userId, selection),
        customer: {
          email: user.email,
          ...(user.name ? { name: user.name } : {}),
        },
        successUrl: successUrl.toString(),
        metadata: {
          referenceId: auth.userId,
          userId: auth.userId,
          plan: selection.plan,
          interval: selection.plan === "pro" ? selection.interval : "once",
          withdrawalWaiver: "true",
          withdrawalWaiverAt: waiverAt.toISOString(),
          termsVersion: LEGAL_EFFECTIVE_DATE,
          ...(discountCode ? { student: "true" } : {}),
          ...(lifetimeReservation
            ? { lifetimeReservationId: lifetimeReservation.reservation.id }
            : {}),
        },
      },
      { timeoutMs: CREATE_TIMEOUT_MS }
    );
    if (!checkout.checkoutUrl) {
      throw new Error("Creem did not return a checkout URL.");
    }
    // Before the URL leaves: a checkout that can be paid is always on file.
    await rememberCheckout(auth.userId, {
      id: checkout.id,
      checkoutUrl: checkout.checkoutUrl,
    });
    if (lifetimeReservation) {
      await attachLifetimeCheckout(lifetimeReservation.reservation.id, {
        id: checkout.id,
        checkoutUrl: checkout.checkoutUrl,
      });
    }

    return NextResponse.json({ url: checkout.checkoutUrl });
  } catch (error) {
    await logger.error(
      "Failed to create Creem checkout",
      { error: error instanceof Error ? error.message : String(error) },
      LOG_SOURCE
    );
    return NextResponse.json(
      { error: "Could not start checkout." },
      { status: 502 }
    );
  }
}
