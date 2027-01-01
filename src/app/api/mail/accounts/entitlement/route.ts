import { NextRequest, NextResponse } from "next/server";

import { MailProvider } from "@prisma/client";

import { routeErrorResponse } from "@/lib/api/route-error";
import { authenticateRequest } from "@/lib/auth/api-auth";
import { canAddMailbox } from "@/lib/entitlements";

const LOG_SOURCE = "MailEntitlementAPI";

/**
 * Whether another mailbox fits the plan, asked before the IMAP form opens so
 * nobody types a password only to be refused. Gmail and Outlook answer the
 * same from their OAuth start routes.
 */
export async function GET(request: NextRequest) {
  const auth = await authenticateRequest(request, LOG_SOURCE);
  if ("response" in auth) return auth.response;
  try {
    const address = request.nextUrl.searchParams.get("address");
    const { allowed, limit } = await canAddMailbox(
      auth.userId,
      address ? { provider: MailProvider.IMAP, address } : undefined
    );
    return NextResponse.json({ allowed, limit });
  } catch (error) {
    return routeErrorResponse(
      error,
      "Failed to check the mailbox limit",
      LOG_SOURCE,
      "Could not check your plan."
    );
  }
}
