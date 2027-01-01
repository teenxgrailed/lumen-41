import { guardedLookup, isPrivateAddress } from "@/services/imports/safe-fetch";
import net from "node:net";
import { Agent, type Dispatcher, buildConnector } from "undici";

const connect = buildConnector({ lookup: guardedLookup as never });

/**
 * Connects to public addresses only. The check is made for the connection
 * itself, so it holds for every request made through it: the first address,
 * each redirect, each link the other server names, and a name that resolves
 * differently the second time. For clients that make their own requests and
 * take `fetch` options; `safeFetch` is the choice everywhere else.
 */
const publicDispatcher: Dispatcher = new Agent({
  connect(options, callback) {
    // An address written as an IP is connected to without a lookup.
    const host = options.hostname.replace(/^\[|\]$/g, "");
    if (net.isIP(host) && isPrivateAddress(host)) {
      callback(new Error("Refusing to connect to a non-public address."), null);
      return;
    }
    connect(options, callback);
  },
});

/** `fetch` options that keep a request on public addresses. */
export const PUBLIC_ONLY = {
  dispatcher: publicDispatcher,
} as unknown as RequestInit;
