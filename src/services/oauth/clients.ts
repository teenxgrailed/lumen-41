import type { OAuthClient } from "@prisma/client";
import { z } from "zod";

import { newDate } from "@/lib/date-utils";
import { logger } from "@/lib/logger";
import { prisma } from "@/lib/prisma";

import { UNUSED_CLIENT_TTL_MS } from "./constants";
import { randomToken } from "./crypto";
import {
  FIRST_PARTY_CLIENTS,
  FIRST_PARTY_KIND,
  firstPartyRedirectUris,
  isFirstPartyClientId,
} from "./first-party";
import { LOOPBACK_HOSTS, isAllowedRedirectUri } from "./redirect-uri";
import { type SafeFetchDeps, safeFetchJson } from "./safe-fetch";

const LOG_SOURCE = "OAuthClients";

/** A client metadata document is refetched after this long. */
const CIMD_CACHE_MS = 24 * 60 * 60 * 1000;
const MAX_REDIRECT_URIS = 10;

export class ClientError extends Error {
  constructor(
    public readonly code:
      | "invalid_client_metadata"
      | "invalid_redirect_uri"
      | "invalid_client",
    message: string
  ) {
    super(message);
    this.name = "ClientError";
  }
}

const clientMetadataShape = z.object({
  redirect_uris: z.array(z.string()).min(1).max(MAX_REDIRECT_URIS),
  client_name: z.string().trim().max(100).optional(),
  client_uri: z.string().url().optional(),
  logo_uri: z.string().url().optional(),
  // Only public clients ("none") are served. A client may still list other
  // methods it can use: ChatGPT's document says token_endpoint_auth_method
  // "private_key_jwt" (its stated preference) next to
  // token_endpoint_auth_methods_supported ["none", "private_key_jwt"], and
  // picks from the overlap with our metadata, which is only "none". What
  // matters is that the client can use "none", checked below.
  token_endpoint_auth_method: z.string().max(100).optional(),
  token_endpoint_auth_methods_supported: z
    .array(z.string().max(100))
    .max(10)
    .optional(),
  // Clients list every grant they can use (Claude adds jwt-bearer). We only
  // issue authorization_code + refresh_token, so extra grants are ignored, but
  // a client that cannot do authorization_code cannot use this server at all.
  grant_types: z
    .array(z.string().max(200))
    .max(10)
    .refine((g) => g.includes("authorization_code"), {
      message: "grant_types must include authorization_code",
    })
    .optional(),
  response_types: z.array(z.literal("code")).optional(),
});

/** The shared document rules: grants and a token auth method we serve. */
export const clientMetadata = clientMetadataShape.superRefine((meta, ctx) => {
  const canUseNone = meta.token_endpoint_auth_methods_supported
    ? meta.token_endpoint_auth_methods_supported.includes("none")
    : !meta.token_endpoint_auth_method ||
      meta.token_endpoint_auth_method === "none";
  if (!canUseNone) {
    ctx.addIssue({
      code: "custom",
      message: 'token_endpoint_auth_method must allow "none"',
    });
  }
});

function checkRedirects(uris: string[]) {
  const bad = uris.find((uri) => !isAllowedRedirectUri(uri));
  if (bad) {
    throw new ClientError(
      "invalid_redirect_uri",
      `Redirect URIs must be https, or http on a loopback address: ${bad}`
    );
  }
}

function httpsOnly(uri: string | undefined) {
  return uri && uri.startsWith("https://") ? uri : null;
}

/** RFC 7591 dynamic registration. Public clients only (no secret). */
export async function registerClient(body: unknown) {
  const parsed = clientMetadata.safeParse(body);
  if (!parsed.success) {
    throw new ClientError(
      "invalid_client_metadata",
      parsed.error.issues[0]?.message ?? "Invalid client metadata"
    );
  }
  const meta = parsed.data;
  checkRedirects(meta.redirect_uris);
  const client = await prisma.oAuthClient.create({
    data: {
      clientId: randomToken("ndt_client_"),
      kind: "dcr",
      name: meta.client_name || "MCP client",
      redirectUris: meta.redirect_uris,
      clientUri: httpsOnly(meta.client_uri),
      logoUri: httpsOnly(meta.logo_uri),
    },
  });
  return {
    client_id: client.clientId,
    client_id_issued_at: Math.floor(client.createdAt.getTime() / 1000),
    client_name: client.name,
    redirect_uris: client.redirectUris,
    token_endpoint_auth_method: "none",
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
  };
}

/**
 * Removes dynamically registered clients that never got a token. Clients
 * register freely (claude.ai registers on every new connection attempt), so
 * an abandoned attempt must not stay forever.
 */
export async function cleanupUnusedClients(now = newDate()) {
  const { count } = await prisma.oAuthClient.deleteMany({
    where: {
      kind: "dcr",
      lastUsedAt: null,
      createdAt: { lt: new Date(now.getTime() - UNUSED_CLIENT_TTL_MS) },
      tokens: { none: {} },
    },
  });
  if (count) {
    await logger.info("Removed unused OAuth clients", { count }, LOG_SOURCE);
  }
  return count;
}

/** A CIMD client_id: an https URL with a path, no fragment or credentials. */
export function isMetadataDocumentUrl(clientId: string): boolean {
  try {
    const url = new URL(clientId);
    return (
      url.protocol === "https:" &&
      url.pathname !== "/" &&
      !url.hash &&
      !url.username &&
      !url.password
    );
  } catch {
    return false;
  }
}

async function fetchMetadataDocument(
  clientId: string,
  deps?: SafeFetchDeps
): Promise<OAuthClient> {
  let doc: unknown;
  try {
    doc = await safeFetchJson(clientId, { deps });
  } catch (error) {
    // The reason stays in the log: echoing it (DNS answers, refusals) on the
    // consent page would turn it into a probe of internal names.
    await logger.warn(
      "Client metadata document could not be fetched",
      {
        host: new URL(clientId).host,
        error: error instanceof Error ? error.message : "Unknown error",
      },
      LOG_SOURCE
    );
    throw new ClientError(
      "invalid_client",
      "The client's metadata could not be loaded."
    );
  }
  const parsed = clientMetadata
    .and(z.object({ client_id: z.string() }))
    .safeParse(doc);
  if (!parsed.success) {
    // An app's own document was refused: nobody at Needt hears of it otherwise.
    await logger.warn(
      "Client metadata document refused",
      {
        host: new URL(clientId).host,
        fields: parsed.error.issues.map((issue) => issue.path.join(".")),
      },
      LOG_SOURCE
    );
    throw new ClientError(
      "invalid_client_metadata",
      "The client metadata document is not valid."
    );
  }
  if (parsed.data.client_id !== clientId) {
    throw new ClientError(
      "invalid_client_metadata",
      "The document's client_id does not match its URL."
    );
  }
  checkRedirects(parsed.data.redirect_uris);
  const data = {
    kind: "cimd",
    name: parsed.data.client_name || new URL(clientId).host,
    redirectUris: parsed.data.redirect_uris,
    clientUri: httpsOnly(parsed.data.client_uri),
    logoUri: httpsOnly(parsed.data.logo_uri),
    metadataFetchedAt: newDate(),
  };
  return prisma.oAuthClient.upsert({
    where: { clientId },
    update: data,
    create: { clientId, ...data },
  });
}

/** A client_id whose document failed is not fetched again for a while. */
const NEGATIVE_CACHE_MS = 5 * 60 * 1000;
const NEGATIVE_CACHE_MAX = 5_000;
const failedFetches = new Map<string, number>();

function rememberFailure(clientId: string) {
  if (failedFetches.size >= NEGATIVE_CACHE_MAX) failedFetches.clear();
  failedFetches.set(clientId, newDate().getTime() + NEGATIVE_CACHE_MS);
}

export function forgetFailedFetches() {
  failedFetches.clear();
}

export interface ResolveClientOptions {
  deps?: SafeFetchDeps;
  /**
   * Called before a CIMD document is fetched over the network (a cache
   * miss); false refuses the fetch. Routes pass their IP and global limits.
   */
  allowFetch?: () => Promise<boolean>;
}

/**
 * A first-party client's row, made on first use and refreshed whenever the
 * redirect URIs in the environment change, so codes and tokens keep a
 * foreign key to it. Nothing is written while the row already matches.
 */
async function resolveFirstPartyClient(clientId: string): Promise<OAuthClient> {
  const { name } = FIRST_PARTY_CLIENTS[clientId];
  const redirectUris = firstPartyRedirectUris(clientId);
  const existing = await prisma.oAuthClient.findUnique({ where: { clientId } });
  if (
    existing &&
    existing.kind === FIRST_PARTY_KIND &&
    existing.name === name &&
    existing.redirectUris.length === redirectUris.length &&
    existing.redirectUris.every((uri, i) => uri === redirectUris[i])
  ) {
    return existing;
  }
  const data = { kind: FIRST_PARTY_KIND, name, redirectUris };
  return prisma.oAuthClient.upsert({
    where: { clientId },
    update: data,
    create: { clientId, ...data },
  });
}

/**
 * The client behind a client_id: a registered one, or — for an https URL —
 * the client its metadata document describes (fetched safely, cached a day,
 * failures remembered for five minutes).
 */
export async function resolveClient(
  clientId: string,
  options: ResolveClientOptions | SafeFetchDeps = {}
): Promise<OAuthClient> {
  const opts: ResolveClientOptions =
    "lookup" in options ? { deps: options } : options;
  if (isMetadataDocumentUrl(clientId)) {
    const cached = await prisma.oAuthClient.findUnique({ where: { clientId } });
    const fresh =
      cached?.metadataFetchedAt &&
      newDate().getTime() - cached.metadataFetchedAt.getTime() < CIMD_CACHE_MS;
    if (fresh && cached) return cached;
    if ((failedFetches.get(clientId) ?? 0) > newDate().getTime()) {
      throw new ClientError(
        "invalid_client",
        "The client's metadata could not be loaded."
      );
    }
    if (opts.allowFetch && !(await opts.allowFetch())) {
      throw new ClientError(
        "invalid_client",
        "Too many new clients right now. Try again in a minute."
      );
    }
    try {
      return await fetchMetadataDocument(clientId, opts.deps);
    } catch (error) {
      rememberFailure(clientId);
      throw error;
    }
  }
  if (isFirstPartyClientId(clientId)) return resolveFirstPartyClient(clientId);
  const client = await prisma.oAuthClient.findUnique({ where: { clientId } });
  if (!client || client.kind !== "dcr") {
    throw new ClientError("invalid_client", "Unknown client.");
  }
  return client;
}

/**
 * Hosts whose client metadata documents Needt recognises: the consent page
 * shows no "cannot confirm who made it" caution for them. Extend with
 * OAUTH_TRUSTED_CLIENT_HOSTS (comma separated).
 */
const TRUSTED_CLIENT_HOSTS = [
  "claude.ai",
  "claude.com",
  "anthropic.com",
  "chatgpt.com",
  "openai.com",
];

export function isTrustedClientHost(host: string): boolean {
  const extra = (process.env.OAUTH_TRUSTED_CLIENT_HOSTS ?? "")
    .split(",")
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
  const h = host.toLowerCase();
  return [...TRUSTED_CLIENT_HOSTS, ...extra].some(
    (trusted) => h === trusted || h.endsWith(`.${trusted}`)
  );
}

/**
 * Where a client says it comes from, for the consent page: the host of its
 * CIMD URL (proved by serving the document) or, for a self-registered
 * client, the host it sends the person back to (all it can prove).
 */
export function clientOrigin(
  client: Pick<OAuthClient, "kind" | "clientId">,
  redirectUri: string
): { host: string; trusted: boolean } {
  const host =
    client.kind === "cimd"
      ? new URL(client.clientId).host
      : new URL(redirectUri).host;
  return { host, trusted: client.kind === "cimd" && isTrustedClientHost(host) };
}

/**
 * Apps Needt can name on the consent page, by the exact address the code goes
 * back to (each vendor's documentation, checked 31.12.2026). The name comes
 * from here, never from the client: registration is open to anybody. Compared
 * as a whole string, never by host.
 */
const KNOWN_CALLBACKS: Readonly<Record<string, string>> = {
  "https://claude.ai/api/mcp/auth_callback": "Claude",
  "https://chatgpt.com/connector_platform_oauth_redirect": "ChatGPT",
  "https://cursor.com/agents/mcp/oauth/callback": "Cursor",
};

export interface ConsentCaller {
  /**
   * known: Needt knows whose address the code goes to. local: any program on
   * the person's computer may be listening there. unknown: the name is only
   * what the app says about itself.
   */
  kind: "known" | "local" | "unknown";
  name: string;
  host: string;
}

/**
 * Who asks, for the consent page. Looks at the address of this request, not at
 * the client's list: one client may register a web and a localhost address.
 */
export function consentCaller(
  client: Pick<OAuthClient, "kind" | "clientId" | "name">,
  redirectUri: string
): ConsentCaller {
  const origin = clientOrigin(client, redirectUri);
  if (Object.hasOwn(KNOWN_CALLBACKS, redirectUri)) {
    return {
      kind: "known",
      name: KNOWN_CALLBACKS[redirectUri],
      host: new URL(redirectUri).host,
    };
  }
  if (LOOPBACK_HOSTS.has(new URL(redirectUri).hostname)) {
    return { kind: "local", name: client.name, host: origin.host };
  }
  return {
    kind: origin.trusted ? "known" : "unknown",
    name: client.name,
    host: origin.host,
  };
}
