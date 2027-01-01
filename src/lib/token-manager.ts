import { Prisma } from "@prisma/client";

import { getOutlookCredentials } from "@/lib/auth";
import {
  openConnectedAccountTokens,
  sealConnectedAccountTokens,
} from "@/lib/connected-account-secrets";
import {
  createGoogleMailOAuthClient,
  createGoogleOAuthClient,
} from "@/lib/google";
import { logger } from "@/lib/logger";
import { MicrosoftSignInUnavailableError } from "@/lib/microsoft-unavailable";
import { prisma } from "@/lib/prisma";

import { newDate } from "./date-utils";
import { MICROSOFT_GRAPH_AUTH_ENDPOINTS } from "./outlook";

const LOG_SOURCE = "TokenManager";

export type Provider = "GOOGLE" | "GOOGLE_MAIL" | "OUTLOOK" | "CALDAV";

/**
 * Mail's own Google client issues a different grant than the main client, so it
 * gets its own row: sharing the calendar row would overwrite that refresh
 * token with one the main client cannot use.
 */
export const GOOGLE_MAIL_PROVIDER: Provider = "GOOGLE_MAIL";

interface TokenInfo {
  accessToken: string;
  refreshToken?: string;
  expiresAt: Date;
}

/** Waits before the second and third try of a refresh that may work now. */
const REFRESH_RETRY_MS = [250, 1_000];

/** Posts the refresh, again after a network failure, throttling or an outage. */
async function postMicrosoftRefresh(params: URLSearchParams) {
  for (let attempt = 0; ; attempt += 1) {
    const response = await fetch(MICROSOFT_GRAPH_AUTH_ENDPOINTS.token, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: params.toString(),
    }).catch(() => null);
    const passing =
      !response || response.status === 429 || response.status >= 500;
    if (passing && attempt < REFRESH_RETRY_MS.length) {
      await new Promise((resolve) =>
        setTimeout(resolve, REFRESH_RETRY_MS[attempt])
      );
      continue;
    }
    if (!response) throw new MicrosoftSignInUnavailableError();
    return response;
  }
}

export class TokenManager {
  private static instance: TokenManager;
  private constructor() {}

  public static getInstance(): TokenManager {
    if (!TokenManager.instance) {
      TokenManager.instance = new TokenManager();
    }
    return TokenManager.instance;
  }

  // Every read of stored tokens in this class goes through here, so callers
  // always receive plaintext and the database only ever holds ciphertext.
  private async findAccount(accountId: string, userId: string) {
    const account = await prisma.connectedAccount.findUnique({
      where: { id: accountId, userId },
    });
    return account ? openConnectedAccountTokens(account) : null;
  }

  async getTokens(
    accountId: string,
    userId: string
  ): Promise<TokenInfo | null> {
    const account = await this.findAccount(accountId, userId);

    if (!account) {
      return null;
    }

    return {
      accessToken: account.accessToken,
      refreshToken: account.refreshToken || undefined,
      expiresAt: account.expiresAt,
    };
  }

  async getValidAccessToken(
    provider: Extract<Provider, "GOOGLE" | "GOOGLE_MAIL" | "OUTLOOK">,
    accountId: string,
    userId: string
  ): Promise<string | null> {
    const tokens = await this.getTokens(accountId, userId);
    if (!tokens) return null;
    if (tokens.expiresAt.getTime() > newDate().getTime() + 60_000) {
      return tokens.accessToken;
    }
    const refreshed =
      provider === "GOOGLE" || provider === GOOGLE_MAIL_PROVIDER
        ? await this.refreshGoogleTokens(accountId, userId)
        : await this.refreshOutlookTokens(accountId, userId);
    return refreshed?.accessToken ?? null;
  }

  async refreshGoogleTokens(
    accountId: string,
    userId: string
  ): Promise<TokenInfo | null> {
    const account = await this.findAccount(accountId, userId);

    if (!account || !account.refreshToken) {
      return null;
    }

    // A refresh token only works with the client that issued it. Null means
    // the main client (every grant before Mail got its own).
    let oauth2Client;
    if (account.oauthClient === "mail") {
      const mail = await createGoogleMailOAuthClient({
        redirectUrl: `${process.env.NEXTAUTH_URL}/api/mail/oauth/google/callback`,
      });
      if (mail.client !== "mail") {
        await logger.error(
          "Mail account was issued by the mail Google client, but GOOGLE_MAIL_CLIENT_ID/SECRET are unset",
          { accountId },
          LOG_SOURCE
        );
        return null;
      }
      oauth2Client = mail.oauth2Client;
    } else {
      oauth2Client = await createGoogleOAuthClient({
        redirectUrl: `${process.env.NEXTAUTH_URL}/api/auth/callback/google`,
      });
    }

    oauth2Client.setCredentials({
      refresh_token: account.refreshToken,
    });

    try {
      const response = await oauth2Client.refreshAccessToken();
      // expiry_date is an absolute epoch-ms timestamp, not a duration.
      const expiresAt = newDate(
        response.credentials.expiry_date || Date.now() + 3600 * 1000
      );

      // Update tokens in database
      const updatedAccount = await prisma.connectedAccount.update({
        where: { id: accountId, userId },
        data: sealConnectedAccountTokens({
          accessToken: response.credentials.access_token!,
          refreshToken:
            response.credentials.refresh_token || account.refreshToken,
          expiresAt,
        }),
      });

      const opened = openConnectedAccountTokens(updatedAccount);
      return {
        accessToken: opened.accessToken,
        refreshToken: opened.refreshToken || undefined,
        expiresAt: opened.expiresAt,
      };
    } catch (error) {
      await logger.error(
        "Failed to refresh Google tokens",
        { error: error instanceof Error ? error.message : String(error) },
        LOG_SOURCE
      );
      return null;
    }
  }

  async storeTokens(
    provider: Provider,
    email: string,
    tokens: {
      accessToken: string;
      refreshToken?: string;
      expiresAt: Date;
    },
    userId: string,
    options?: { oauthClient?: "main" | "mail" }
  ): Promise<string> {
    // Upsert one OAuth account per (userId, provider, email). We can't use a
    // named composite unique input here because the ConnectedAccount uniqueness
    // key now includes caldavUrl (NULLS NOT DISTINCT) so multiple CalDAV servers
    // can be connected; OAuth rows (caldavUrl is null) still collide on
    // (userId, provider, email). To keep this path idempotent under concurrent
    // first-time callbacks (two OAuth callbacks racing to create the same
    // account), we update an existing row if found, otherwise create - and if
    // the create loses the race and hits the unique constraint (P2002), we fall
    // back to updating the row the winner just inserted.
    const data = sealConnectedAccountTokens({
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      expiresAt: tokens.expiresAt,
    });
    // Recorded for Google only; absent keeps whatever the row already says.
    if (
      options?.oauthClient &&
      (provider === "GOOGLE" || provider === GOOGLE_MAIL_PROVIDER)
    ) {
      Object.assign(data, { oauthClient: options.oauthClient });
    }

    const existing = await prisma.connectedAccount.findFirst({
      where: { userId, provider, email },
    });

    if (existing) {
      const updated = await prisma.connectedAccount.update({
        where: { id: existing.id },
        data,
      });
      return updated.id;
    }

    try {
      const created = await prisma.connectedAccount.create({
        data: { provider, email, userId, ...data },
      });
      return created.id;
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      ) {
        // A concurrent callback created the row first; update it instead.
        const raced = await prisma.connectedAccount.findFirst({
          where: { userId, provider, email },
        });
        if (raced) {
          const updated = await prisma.connectedAccount.update({
            where: { id: raced.id },
            data,
          });
          return updated.id;
        }
      }
      throw error;
    }
  }

  async refreshOutlookTokens(
    accountId: string,
    userId: string
  ): Promise<TokenInfo | null> {
    const account = await this.findAccount(accountId, userId);

    if (!account || !account.refreshToken) {
      return null;
    }

    // Get credentials using the helper function
    const { clientId, clientSecret } = await getOutlookCredentials();

    const params = new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: account.refreshToken,
      grant_type: "refresh_token",
    });

    try {
      const response = await postMicrosoftRefresh(params);

      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as {
          error?: string;
        } | null;
        /* Only these say the grant is gone. Anything else (an outage, our own
           client secret) must not ask the person to reconnect. */
        if (
          ![
            "invalid_grant",
            "interaction_required",
            "consent_required",
          ].includes(body?.error ?? "")
        ) {
          throw new MicrosoftSignInUnavailableError(response.status);
        }
        throw new Error(`Token refresh failed: ${body?.error}`);
      }

      const data = await response.json();
      const expiresAt = newDate(Date.now() + data.expires_in * 1000);

      // Update tokens in database
      const updatedAccount = await prisma.connectedAccount.update({
        where: { id: accountId, userId },
        data: sealConnectedAccountTokens({
          accessToken: data.access_token,
          refreshToken: data.refresh_token || account.refreshToken,
          expiresAt,
        }),
      });

      const opened = openConnectedAccountTokens(updatedAccount);
      return {
        accessToken: opened.accessToken,
        refreshToken: opened.refreshToken || undefined,
        expiresAt: opened.expiresAt,
      };
    } catch (error) {
      await logger.error(
        "Failed to refresh Outlook tokens",
        { error: error instanceof Error ? error.message : String(error) },
        LOG_SOURCE
      );
      if (error instanceof MicrosoftSignInUnavailableError) throw error;
      return null;
    }
  }

  // For CalDAV, we don't need to refresh tokens as we store the password directly
  // This method is provided for consistency with other providers
  async refreshCalDAVTokens(
    accountId: string,
    userId: string
  ): Promise<TokenInfo | null> {
    const account = await this.findAccount(accountId, userId);

    if (!account) {
      return null;
    }

    // For CalDAV, we just return the existing tokens
    return {
      accessToken: account.accessToken,
      expiresAt: account.expiresAt,
    };
  }
}
