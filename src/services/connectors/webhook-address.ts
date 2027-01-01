import { assertPublicHost } from "@/services/oauth/safe-fetch";

/**
 * Why a webhook address cannot be saved, or null when it can. The same rules
 * `safeFetch` applies at delivery (http or https, no credentials, public hosts
 * only), asked up front so a bad address is not saved and then never called.
 */
export async function webhookAddressError(
  value: string
): Promise<string | null> {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return "Enter a full address, like https://example.com/hook.";
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    return "Use an address that starts with https:// or http://.";
  }
  if (url.username || url.password) {
    return "Leave the user name and password out of the address.";
  }
  try {
    await assertPublicHost(url.hostname);
  } catch {
    return "Needt can't reach that address. Use a public one.";
  }
  return null;
}
