import { getServerSession } from "next-auth";
import { headers } from "next/headers";
import { redirect } from "next/navigation";

import {
  clientRedirect,
  completeFirstPartyAuthorization,
  validateAuthorizationRequest,
} from "@/services/oauth/authorize";
import { consentCaller } from "@/services/oauth/clients";
import {
  AUTHORIZE_PARAMS,
  SCOPE_LABELS,
  consentWorkspaces,
} from "@/services/oauth/consent";
import {
  AUTHORIZE_LIMIT_PER_MINUTE,
  cimdFetchGuard,
  ipFromHeaders,
  limitAuthorize,
} from "@/services/oauth/limits";

import { Button } from "@/components/ui/button";

import { isAdminUserId } from "@/lib/auth/admin-role";
import { getAuthOptions } from "@/lib/auth/auth-options";
import { getEmailVerificationStatus } from "@/lib/auth/email-verification-access";
import { SECTION_TITLES } from "@/lib/needt3/section-titles";

import { BrowserLocaleInputs } from "./BrowserLocaleInputs";
import { WorkspacePicker } from "./WorkspacePicker";

export const dynamic = "force-dynamic";
export const metadata = { title: SECTION_TITLES.connectApp };

type PageProps = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <main className="grid min-h-dvh place-items-center bg-background px-4 py-10 text-foreground">
      <div className="w-full max-w-md rounded-xl border border-border bg-card p-6 text-[13px]">
        {children}
      </div>
    </main>
  );
}

/**
 * OAuth consent for MCP clients (claude.ai, ChatGPT, Claude Code). Shows who
 * asks, where the answer goes, and what they may do; the person picks the
 * workspace the connection is limited to. The decision is a plain form POST
 * to /oauth/authorize/decision, which validates everything again.
 */
export default async function AuthorizePage({ searchParams }: PageProps) {
  const raw = await searchParams;
  const params = new URLSearchParams();
  for (const key of AUTHORIZE_PARAMS) {
    const value = raw[key];
    if (typeof value === "string") params.set(key, value);
  }

  // Before anything that could fetch a client document: per-IP limit.
  const ip = ipFromHeaders(await headers());
  if (
    await limitAuthorize(ip, "/oauth/authorize", AUTHORIZE_LIMIT_PER_MINUTE)
  ) {
    return (
      <Shell>
        <h1 className="text-[15px] font-semibold">Too many attempts</h1>
        <p className="mt-2 text-muted-foreground">
          Wait a minute and start the connection again.
        </p>
      </Shell>
    );
  }

  const result = await validateAuthorizationRequest(params, {
    allowFetch: cimdFetchGuard(ip, "/oauth/authorize"),
  });
  if (!result.ok && result.kind === "page") {
    return (
      <Shell>
        <h1 className="text-[15px] font-semibold">This link cannot connect</h1>
        <p className="mt-2 text-muted-foreground">{result.description}</p>
        <p className="mt-3 text-[12px] text-muted-foreground">
          Nothing was shared. Start the connection again from the app you came
          from.
        </p>
      </Shell>
    );
  }
  if (!result.ok) {
    redirect(
      clientRedirect(result.redirectUri, {
        error: result.error,
        error_description: result.description,
        state: result.state,
      })
    );
  }

  const session = await getServerSession(await getAuthOptions());
  if (!session?.user?.id) {
    redirect(
      `/auth/signin?callbackUrl=${encodeURIComponent(`/oauth/authorize?${params.toString()}`)}`
    );
  }

  const verification = await getEmailVerificationStatus(session.user.id);
  if (verification.required && !verification.verified) {
    return (
      <Shell>
        <h1 className="text-[15px] font-semibold">Confirm your email first</h1>
        <p className="mt-2 text-muted-foreground">
          Open Needt and confirm {verification.email ?? "your email"}, then
          start the connection again.
        </p>
        <p className="mt-3 text-[12px] text-muted-foreground">
          Nothing was shared.
        </p>
      </Shell>
    );
  }

  const { request } = result;
  // Needt's own apps (sign in with a Needt account) get no consent screen.
  if (request.oidc) {
    redirect(await completeFirstPartyAuthorization(request, session.user.id));
  }
  const [workspaces, offerAdmin] = await Promise.all([
    consentWorkspaces(session.user.id),
    isAdminUserId(session.user.id),
  ]);
  const redirectHost = new URL(request.redirectUri).host;
  const caller = consentCaller(request.client, request.redirectUri);
  const wantsWrite = request.scopes.includes("needt.write");
  const wantsMail = request.scopes.includes("mail.read");

  return (
    <Shell>
      <h1 className="text-[15px] font-semibold">
        Connect {caller.name} to Needt?
      </h1>
      <p className="mt-1 text-[12px] text-muted-foreground" data-client-host>
        from <span className="font-medium text-foreground">{caller.host}</span>
      </p>
      <p className="mt-2 text-muted-foreground">
        {caller.name} will act as {session.user.email ?? "you"}. After you allow
        it, Needt sends you back to{" "}
        <span className="font-medium text-foreground">{redirectHost}</span>.
      </p>
      <p
        className="mt-2 text-[12px] text-muted-foreground"
        data-client-caution={caller.kind}
      >
        {caller.kind === "known" ? (
          <>
            Only continue if you started this connection yourself, just now. If
            someone sent you this link, cancel.
          </>
        ) : caller.kind === "local" ? (
          <>
            An app on this computer calls itself &quot;{caller.name}&quot;.
            Needt cannot confirm which app it is. Only continue if you started
            this connection yourself, just now.
          </>
        ) : (
          <>
            Needt cannot confirm who made this app; the name is what the app
            says about itself. Only continue if you started this connection from{" "}
            {caller.host}.
          </>
        )}
      </p>

      <form method="post" action="/oauth/authorize/decision" className="mt-5">
        {AUTHORIZE_PARAMS.map((key) => {
          const value = params.get(key);
          return value === null ? null : (
            <input key={key} type="hidden" name={key} value={value} />
          );
        })}

        <BrowserLocaleInputs />

        <fieldset className="space-y-2">
          <legend className="mb-2 text-[12px] font-medium text-muted-foreground">
            It may
          </legend>
          <label className="flex items-start gap-2">
            <input type="checkbox" checked disabled className="mt-0.5" />
            <span>{SCOPE_LABELS["needt.read"]}</span>
          </label>
          {wantsWrite ? (
            <label className="flex items-start gap-2">
              <input
                type="checkbox"
                name="write"
                defaultChecked
                className="mt-0.5"
              />
              <span>{SCOPE_LABELS["needt.write"]}</span>
            </label>
          ) : null}
          {wantsMail ? (
            <label className="flex items-start gap-2">
              <input type="checkbox" name="mail" className="mt-0.5" />
              <span>
                {SCOPE_LABELS["mail.read"]}
                <span className="block text-[12px] text-muted-foreground">
                  Off unless you tick it. Message bodies are not shared.
                </span>
              </span>
            </label>
          ) : null}
          {offerAdmin ? (
            <label className="flex items-start gap-2" data-consent-admin>
              <input type="checkbox" name="admin" className="mt-0.5" />
              <span>
                {SCOPE_LABELS["needt.admin.read"]}
                <span className="block text-[12px] text-muted-foreground">
                  Off unless you tick it. Read only: it cannot change plans,
                  flags or accounts. Every read is recorded in the admin audit
                  log.
                </span>
              </span>
            </label>
          ) : null}
        </fieldset>

        <div className="mt-5">
          <span className="mb-1 block text-[12px] font-medium text-muted-foreground">
            Only in this workspace
          </span>
          <WorkspacePicker
            workspaces={workspaces.map(({ workspace, role }) => ({
              id: workspace.id,
              label: `${workspace.name} (${role.toLowerCase()})`,
            }))}
          />
        </div>

        <div className="mt-6 flex justify-end gap-2">
          <Button type="submit" name="decision" value="deny" variant="outline">
            Cancel
          </Button>
          <Button
            type="submit"
            name="decision"
            value="allow"
            variant="secondary"
          >
            Allow
          </Button>
        </div>
        <p className="mt-4 text-[12px] text-muted-foreground">
          You can disconnect it any time in Settings › Connected apps.
        </p>
      </form>
    </Shell>
  );
}
