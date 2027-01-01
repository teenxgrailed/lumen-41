/**
 * Where the remote MCP server lives and how it is described to OAuth clients.
 * Every value can be overridden from the environment so a staging host or a
 * local check can run the same code; the defaults are production.
 *
 * - The canonical resource is `https://mcp.needt.app/mcp` (RFC 8707 / 9728).
 *   OAuth access tokens are bound to exactly this string.
 * - `https://use.needt.app/api/mcp` keeps answering for clients that send a
 *   personal `needt_` token in a header (`claude mcp add --header`).
 * - The authorization server is the app itself, where the NextAuth session
 *   cookie lives.
 */

/**
 * Scopes a token can carry. Mail is metadata only and needs its own consent.
 * `needt.admin.read` is the read-only view of the Admin area: never a
 * default, never on a personal token, offered at consent only to an admin,
 * and the admin role is checked again on every call.
 * `agents.hub` opens only the agent hub tools; it is carried by named agent
 * tokens and the personal token, not granted through OAuth consent (an OAuth
 * connection reaches the hub with needt.read / needt.write).
 */
export const MCP_SCOPES = [
  "needt.read",
  "needt.write",
  "mail.read",
  "needt.admin.read",
  "agents.hub",
] as const;
export type McpScope = (typeof MCP_SCOPES)[number];

/** Scopes advertised in public metadata: the hub scope is behind a flag. */
export const PUBLIC_MCP_SCOPES = MCP_SCOPES.filter(
  (scope) => scope !== "agents.hub"
);

export const ADMIN_READ_SCOPE = "needt.admin.read" satisfies McpScope;

/** Open to everyone; the API reference inside the app needs a sign-in. */
export const MCP_DOCUMENTATION_URL = "https://needt.app/resources/mcp/";

const DEFAULT_RESOURCE = "https://mcp.needt.app/mcp";
const DEFAULT_ISSUER = "https://use.needt.app";

function cleanUrl(value: string | undefined, fallback: string): string {
  const raw = value?.trim();
  if (!raw) return fallback;
  try {
    return new URL(raw).toString().replace(/\/$/, "");
  } catch {
    return fallback;
  }
}

/** The canonical MCP resource identifier, compared byte for byte. */
export function mcpResource(): string {
  return cleanUrl(process.env.MCP_RESOURCE_URL, DEFAULT_RESOURCE);
}

/**
 * The same server with a short list of tools, for people who add Needt from the
 * Claude directory: `https://mcp.needt.app/claude`. A protected resource of its
 * own, because a client compares `resource` with the address it was given.
 */
export function mcpShortResource(): string {
  return `${new URL(mcpResource()).origin}/claude`;
}

/**
 * Every URL that names the one protected resource: the canonical identifier
 * plus the older `<NEXTAUTH_URL origin>/api/mcp` that people already added as
 * a connector, and the short-list address. Tokens issued for any work at all of
 * them. Metadata and challenges name the address that was asked.
 */
export function mcpResourceAliases(): string[] {
  const appOrigin = new URL(cleanUrl(process.env.NEXTAUTH_URL, DEFAULT_ISSUER))
    .origin;
  return Array.from(
    new Set([mcpResource(), `${appOrigin}/api/mcp`, mcpShortResource()])
  );
}

/** Whether `resource` is the canonical resource or an alias of it, exactly. */
export function isMcpResource(resource: string | null | undefined): boolean {
  return (
    typeof resource === "string" && mcpResourceAliases().includes(resource)
  );
}

/** The host that serves only MCP (`mcp.needt.app`). */
export function mcpHost(): string {
  return new URL(mcpResource()).host;
}

/** The OAuth authorization server's issuer (the app's public origin). */
export function oauthIssuer(): string {
  return cleanUrl(
    process.env.OAUTH_ISSUER_URL ?? process.env.NEXTAUTH_URL,
    DEFAULT_ISSUER
  );
}

/**
 * RFC 9728 metadata URL for the canonical resource: the well-known prefix is
 * inserted before the resource's path (`/mcp`).
 */
export function mcpResourceMetadataUrl(of: string = mcpResource()): string {
  const resource = new URL(of);
  const path = resource.pathname === "/" ? "" : resource.pathname;
  return `${resource.origin}/.well-known/oauth-protected-resource${path}`;
}

/** The body of the protected resource metadata document. */
export function mcpResourceMetadata(resource: string = mcpResource()) {
  return {
    resource,
    authorization_servers: [oauthIssuer()],
    // The short list has no admin tools, so its address does not name the scope.
    scopes_supported: PUBLIC_MCP_SCOPES.filter(
      (scope) => resource !== mcpShortResource() || scope !== ADMIN_READ_SCOPE
    ),
    bearer_methods_supported: ["header"],
    resource_name: "Needt",
    resource_documentation: MCP_DOCUMENTATION_URL,
  };
}

/** What a client is asked for by default: mail needs its own reason. */
const CHALLENGE_SCOPES: McpScope[] = ["needt.read", "needt.write"];

/** The challenge's scope list: the defaults plus what this call needs. */
export function challengeScope(required: readonly string[] = []): string {
  const wanted = new Set<string>([...CHALLENGE_SCOPES, ...required]);
  return MCP_SCOPES.filter((scope) => wanted.has(scope)).join(" ");
}

/** `WWW-Authenticate` for a request without a usable token. */
export function bearerChallenge(resource?: string): string {
  return `Bearer resource_metadata="${mcpResourceMetadataUrl(resource)}", scope="${challengeScope()}"`;
}

/**
 * `WWW-Authenticate` for a token that lacks a scope the call needs. mail.read
 * is only asked for when the call is about mail.
 */
export function insufficientScopeChallenge(
  required: readonly string[],
  resource?: string
): string {
  return `Bearer error="insufficient_scope", scope="${challengeScope(required)}", resource_metadata="${mcpResourceMetadataUrl(resource)}"`;
}
