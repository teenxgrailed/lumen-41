/**
 * A Microsoft sign-in refresh that may work later: the network, throttling, an
 * outage or our own client settings. The stored grant is not known to be dead,
 * so nothing may ask the person to reconnect because of it.
 */
export const MICROSOFT_UNAVAILABLE_PREFIX = "Microsoft sign-in is unavailable";

export class MicrosoftSignInUnavailableError extends Error {
  constructor(status?: number) {
    super(
      `${MICROSOFT_UNAVAILABLE_PREFIX} right now` +
        (status ? ` (HTTP ${status})` : "")
    );
    this.name = "MicrosoftSignInUnavailableError";
  }
}
