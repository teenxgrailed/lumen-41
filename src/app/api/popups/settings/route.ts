import { NextRequest, NextResponse } from "next/server";

import { z } from "zod";

import { authenticateRequest } from "@/lib/auth/api-auth";
import { isFeatureEnabled } from "@/lib/feature-flags";
import { WHATS_NEW_V2 } from "@/lib/feature-flags-keys";
import { prisma } from "@/lib/prisma";
import {
  type WhatsNewPrefs,
  whatsNewFieldsSchema,
  whatsNewPrefsFrom,
} from "@/lib/whats-new/features";

const LOG_SOURCE = "PopupSettingsAPI";

export const runtime = "nodejs";

const bodySchema = z
  .object({ productUpdates: z.boolean().optional(), ...whatsNewFieldsSchema })
  .strict();

const SELECT = {
  productUpdates: true,
  whatsNewFeatures: true,
  whatsNewTips: true,
  whatsNewIntegrations: true,
  whatsNewFrequency: true,
  whatsNewRemindSkipped: true,
} as const;

async function answer(
  userId: string,
  row: (Partial<WhatsNewPrefs> & { productUpdates?: boolean }) | null
) {
  return {
    productUpdates: row?.productUpdates ?? true,
    /** The What's new block replaces the single switch only while this is on. */
    whatsNewV2: await isFeatureEnabled(WHATS_NEW_V2, userId),
    whatsNew: whatsNewPrefsFrom(row),
  };
}

/**
 * GET /api/popups/settings: `{ productUpdates, whatsNewV2, whatsNew }`.
 * `productUpdates` is on until the person turns it off; `whatsNew` is how
 * feature news arrives (per kind: popup | notification | off), how often
 * (every | weekly | never) and whether skipped features are reminded.
 */
export async function GET(request: NextRequest) {
  const auth = await authenticateRequest(request, LOG_SOURCE);
  if ("response" in auth) return auth.response;
  const row = await prisma.userSettings.findUnique({
    where: { userId: auth.userId },
    select: SELECT,
  });
  return NextResponse.json(await answer(auth.userId, row));
}

/**
 * PATCH /api/popups/settings `{ productUpdates?, whatsNewFeatures?,
 * whatsNewTips?, whatsNewIntegrations?, whatsNewFrequency?,
 * whatsNewRemindSkipped? }`. Off hides announcements and feature news only; a
 * plan limit that blocks an action or a trial ending still gets its popup.
 * "How often: Never" also turns `productUpdates` off, and any other choice
 * turns it back on, so the two never disagree.
 */
export async function PATCH(request: NextRequest) {
  const auth = await authenticateRequest(request, LOG_SOURCE);
  if ("response" in auth) return auth.response;
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "That is not valid." }, { status: 400 });
  }
  const data = { ...parsed.data };
  if (data.whatsNewFrequency && data.productUpdates === undefined) {
    data.productUpdates = data.whatsNewFrequency !== "never";
  }
  const row = await prisma.userSettings.upsert({
    where: { userId: auth.userId },
    update: data,
    create: {
      userId: auth.userId,
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      ...data,
    },
    select: SELECT,
  });
  return NextResponse.json(await answer(auth.userId, row));
}
