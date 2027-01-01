import { NextRequest } from "next/server";

import { getOutlookCredentials } from "@/lib/auth";
import { authenticateRequest } from "@/lib/auth/api-auth";
import { connectProviderCalendars } from "@/lib/calendar-connect";
import {
  calendarOAuthStateCookie,
  calendarSettingsRedirect,
  isValidCalendarOAuthState,
} from "@/lib/calendar-oauth";
import { newDate } from "@/lib/date-utils";
import { canAddCalendar } from "@/lib/entitlements";
import { logger } from "@/lib/logger";
import {
  MICROSOFT_GRAPH_AUTH_ENDPOINTS,
  resolveOutlookAccountEmail,
} from "@/lib/outlook";
import {
  OutlookCalendarService,
  getOutlookClient,
  listAllOutlookCalendars,
} from "@/lib/outlook-calendar";
import { TokenManager } from "@/lib/token-manager";

const LOG_SOURCE = "OutlookCalendarAPI";

const settingsRedirect = calendarSettingsRedirect;

/**
 * A work or school tenant that does not let people approve apps themselves:
 * AADSTS65001 (no consent), 90094 / 90095 (an administrator must approve).
 */
function needsAdminApproval(error: string, description: string | null) {
  return (
    error === "consent_required" ||
    /AADSTS(65001|90094|90095)\b/.test(description ?? "")
  );
}

export async function GET(req: NextRequest) {
  try {
    const auth = await authenticateRequest(req, LOG_SOURCE);
    if ("response" in auth) {
      return auth.response;
    }

    const searchParams = req.nextUrl.searchParams;
    const code = searchParams.get("code");
    const error = searchParams.get("error");
    const expectedState = req.cookies.get(
      calendarOAuthStateCookie("outlook")
    )?.value;
    const receivedState = searchParams.get("state");

    if (!isValidCalendarOAuthState(expectedState, receivedState, auth.userId)) {
      return settingsRedirect(req, "outlook", { error: "invalid_state" });
    }

    if (error) {
      logger.error("Outlook auth error:", { error }, LOG_SOURCE);
      return settingsRedirect(req, "outlook", {
        error: needsAdminApproval(error, searchParams.get("error_description"))
          ? "admin_approval"
          : error === "access_denied"
            ? "consent_denied"
            : "callback_failed",
      });
    }

    if (!code) {
      return settingsRedirect(req, "outlook", { error: "missing_code" });
    }

    const userId = auth.userId;
    const { clientId, clientSecret } = await getOutlookCredentials();
    const redirectUrl = `${process.env.NEXTAUTH_URL}/api/calendar/outlook`;

    // Exchange code for tokens
    const params = new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      code,
      redirect_uri: redirectUrl,
      grant_type: "authorization_code",
    });

    const tokenResponse = await fetch(MICROSOFT_GRAPH_AUTH_ENDPOINTS.token, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: params.toString(),
    });

    if (!tokenResponse.ok) {
      logger.error(
        "Failed to exchange code for tokens",
        { status: tokenResponse.status },
        LOG_SOURCE
      );
      return settingsRedirect(req, "outlook", { error: "callback_failed" });
    }

    const tokenData = await tokenResponse.json();
    const expiresAt = newDate(Date.now() + tokenData.expires_in * 1000);

    // Create a temporary account to get user info
    const tempAccount = {
      id: "temp",
      provider: "OUTLOOK",
      email: "",
      accessToken: tokenData.access_token,
      refreshToken: tokenData.refresh_token,
      expiresAt,
      createdAt: newDate(),
      updatedAt: newDate(),
      caldavUrl: null,
      caldavUsername: null,
      syncOptions: null,
      oauthClient: null,
      userId: userId ?? null,
    };

    // Get user info
    const outlookService = new OutlookCalendarService(tempAccount);
    try {
      const userProfile = await outlookService.getUserProfile();
      // Personal Microsoft accounts return `mail: null` from Graph /me and carry
      // the address in `userPrincipalName`; fall back to it so they can connect
      // instead of failing with profile-fetch-failed (issue #97).
      const email = resolveOutlookAccountEmail(userProfile);
      if (!email) {
        logger.error(
          "Failed to get user profile",
          { profile: userProfile?.id ?? "unknown" },
          LOG_SOURCE
        );
        return settingsRedirect(req, "outlook", { error: "callback_failed" });
      }

      // Judged once the address is known, so re-authorising a connected
      // account is not an addition.
      const entitlement = await canAddCalendar(userId, {
        provider: "OUTLOOK",
        email,
      });
      if (!entitlement.allowed) {
        return settingsRedirect(req, "outlook", { error: "limit_reached" });
      }

      // Store tokens
      const tokenManager = TokenManager.getInstance();
      const accountId = await tokenManager.storeTokens(
        "OUTLOOK",
        email,
        {
          accessToken: tokenData.access_token,
          refreshToken: tokenData.refresh_token,
          expiresAt,
        },
        userId ?? "unknown"
      );

      await connectProviderCalendars({
        userId: auth.userId,
        accountId,
        provider: "OUTLOOK",
        calendars: await listAllOutlookCalendars(
          await getOutlookClient(accountId, auth.userId)
        ),
      });

      return settingsRedirect(req, "outlook", { success: "connected" });
    } catch (error) {
      logger.error(
        "Failed to connect the Outlook account's calendars",
        { error: error instanceof Error ? error.message : String(error) },
        LOG_SOURCE
      );
      return settingsRedirect(req, "outlook", { error: "callback_failed" });
    }
  } catch (error) {
    logger.error(
      "Failed to connect Outlook account",
      { error: error instanceof Error ? error.message : String(error) },
      LOG_SOURCE
    );
    return settingsRedirect(req, "outlook", { error: "callback_failed" });
  }
}
