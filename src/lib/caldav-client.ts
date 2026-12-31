import { DAVClient } from "tsdav";

import { PUBLIC_ONLY } from "@/lib/public-dispatcher";

/**
 * The one place a CalDAV client is made. The server names the addresses the
 * client goes on to, so every request is kept on public ones.
 */
export function newCalDAVClient(
  serverUrl: string,
  username: string,
  password: string
): DAVClient {
  return new DAVClient({
    serverUrl,
    credentials: { username, password },
    authMethod: "Basic",
    defaultAccountType: "caldav",
    fetchOptions: PUBLIC_ONLY,
  });
}
