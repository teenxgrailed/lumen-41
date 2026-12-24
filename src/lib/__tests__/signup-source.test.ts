import {
  arrivalFromCookieHeader,
  arrivalFromVisit,
  cleanReferrerHost,
  serializeUtm,
  utmFromCookieHeader,
} from "@/lib/attribution";
import { isFeatureEnabledForEveryone } from "@/lib/feature-flags";
import { prisma } from "@/lib/prisma";
import {
  attributionField,
  carriedAttribution,
  firstArrival,
  forgetArrival,
  rememberArrival,
  signupSourceInBrowser,
} from "@/lib/signup-source";
import {
  recordSignupSource,
  signupSourceFrom,
} from "@/lib/signup-source-server";

jest.mock("@/lib/prisma", () => ({
  prisma: { signupSource: { create: jest.fn() } },
}));
jest.mock("@/lib/feature-flags", () => ({
  isFeatureEnabledForEveryone: jest.fn(),
}));
jest.mock("@/lib/logger", () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

const create = prisma.signupSource.create as jest.Mock;
const flag = isFeatureEnabledForEveryone as jest.Mock;

const request = (values: Record<string, string>) => (name: string) =>
  values[name] ?? null;
const cookie = (value: string) => `needt_utm=${encodeURIComponent(value)}`;

beforeEach(() => {
  jest.clearAllMocks();
  forgetArrival();
  signupSourceInBrowser.enabled = false;
});

describe("the arrival of a visit", () => {
  it("is the campaign tags, and the referring host only without them", () => {
    expect(
      arrivalFromVisit("?utm_source=pinterest", "https://www.google.com/x?q=me")
    ).toEqual({ utm_source: "pinterest" });
    expect(
      arrivalFromVisit("?mode=signup", "https://www.google.com/search?q=me")
    ).toEqual({ ref_host: "google.com" });
    expect(arrivalFromVisit("?ref_host=t.co", "")).toEqual({
      ref_host: "t.co",
    });
  });

  it.each([
    "needt.app",
    "use.needt.app",
    "localhost",
    "127.0.0.1",
    "jira.acme.internal",
    "accounts.google.com",
    "login.microsoftonline.com",
    "checkout.creem.io",
    "not a host",
    "jane@example.com",
  ])("never counts %s as a source", (host) => {
    expect(cleanReferrerHost(host)).toBeNull();
  });

  it("keeps the host in the cookie but never adds it to the event tags", () => {
    const header = cookie(serializeUtm({ ref_host: "reddit.com" })!);
    expect(arrivalFromCookieHeader(header)).toEqual({ ref_host: "reddit.com" });
    expect(utmFromCookieHeader(header)).toEqual({});
  });
});

describe("what a sign-up request may store", () => {
  const carried = "utm_source=tiktok&utm_term=private+words";

  it("takes the carried labels without a choice, never utm_term", () => {
    expect(signupSourceFrom(request({}), carried)).toEqual({
      source: "tiktok",
      medium: null,
      campaign: null,
      content: null,
      referrerHost: null,
    });
  });

  it("does not read the cookie without Accept", () => {
    expect(
      signupSourceFrom(request({ cookie: cookie("utm_source=old") }))
    ).toBeNull();
  });

  it("prefers the first arrival in the cookie once accepted", () => {
    const header = `needt_consent=accepted; ${cookie("utm_source=first")}`;
    expect(signupSourceFrom(request({ cookie: header }), carried)?.source).toBe(
      "first"
    );
  });

  it("stores nothing after Decline, or with GPC or DNT and no Accept", () => {
    const declined = { cookie: "needt_consent=declined" };
    expect(signupSourceFrom(request(declined), carried)).toBeNull();
    expect(signupSourceFrom(request({ "sec-gpc": "1" }), carried)).toBeNull();
    expect(signupSourceFrom(request({ dnt: "1" }), carried)).toBeNull();
  });

  it("ignores anything that is not a short string", () => {
    expect(signupSourceFrom(request({}), { utm_source: "x" })).toBeNull();
    expect(
      signupSourceFrom(request({}), `utm_source=x&a=${"a".repeat(900)}`)
    ).toBeNull();
    expect(
      signupSourceFrom(request({}), "utm_source=jane%40example.com")
    ).toBeNull();
  });
});

describe("recordSignupSource", () => {
  const row = signupSourceFrom(request({}), "utm_source=news");

  it("writes nothing while the flag is off", async () => {
    flag.mockResolvedValue(false);
    await recordSignupSource("u1", row);
    expect(flag).toHaveBeenCalledWith("signup_source");
    expect(create).not.toHaveBeenCalled();
  });

  it("writes one row with the flag on, and never throws", async () => {
    flag.mockResolvedValue(true);
    await recordSignupSource("u1", row);
    expect(create).toHaveBeenCalledWith({ data: { userId: "u1", ...row } });
    create.mockRejectedValueOnce(new Error("db down"));
    await expect(recordSignupSource("u1", row)).resolves.toBeUndefined();
  });
});

describe("in the browser", () => {
  const visit = (search: string, cookies = "", nav: object = {}) => {
    Object.assign(globalThis, {
      window: { location: { search }, navigator: nav },
      document: { cookie: cookies, referrer: "" },
    });
  };
  afterEach(() => {
    Reflect.deleteProperty(globalThis, "window");
    Reflect.deleteProperty(globalThis, "document");
  });

  it("off (as merged): sends nothing extra, so the sign-up request is unchanged", () => {
    visit("?utm_source=x&ref_host=t.co", "needt_consent=accepted");
    rememberArrival("?utm_source=x", "https://reddit.com/r/x");
    expect(firstArrival()).toEqual({});
    expect(carriedAttribution()).toBeUndefined();
    expect(attributionField()).toEqual({});
    const body = { email: "a", attribution: carriedAttribution() };
    expect(JSON.stringify(body)).toBe('{"email":"a"}');
  });

  it("keeps the first arrival of the page load in memory", () => {
    signupSourceInBrowser.enabled = true;
    rememberArrival("?utm_source=first", "");
    rememberArrival("?utm_source=second", "");
    expect(firstArrival()).toEqual({ utm_source: "first" });
    visit("?step=account");
    expect(carriedAttribution()).toBe("utm_source=first");
  });

  it("sends nothing after Decline or under Global Privacy Control", () => {
    signupSourceInBrowser.enabled = true;
    visit("?utm_source=x", "needt_consent=declined");
    expect(carriedAttribution()).toBeUndefined();
    visit("?utm_source=x", "", { globalPrivacyControl: true });
    expect(carriedAttribution()).toBeUndefined();
  });
});
