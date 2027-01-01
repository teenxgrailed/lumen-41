import { NextRequest, NextResponse } from "next/server";

import { runDailyCleanup } from "@/services/operations/cleanup";

import { requireAdmin } from "@/lib/auth/api-auth";
import { requireCronSecret } from "@/lib/cron/auth";

/** The worker runs the same cleanup daily; this is the button and a manual call. */
async function cleanup(request: NextRequest) {
  const cronDenied = requireCronSecret(request);
  if (cronDenied) {
    const adminDenied = await requireAdmin(request);
    if (adminDenied) return adminDenied;
  }
  const summary = await runDailyCleanup();
  if (summary.failed.includes("logs")) {
    return NextResponse.json(
      { error: "Failed to cleanup logs" },
      { status: 500 }
    );
  }
  return NextResponse.json({
    message: `Cleaned up ${summary.logs} expired logs`,
    count: summary.logs,
    ...summary,
  });
}

export const GET = cleanup;
export const POST = cleanup;
