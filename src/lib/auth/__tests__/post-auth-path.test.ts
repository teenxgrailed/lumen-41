import { confirmedNext } from "@/components/needt3/auth/link-logic";

import {
  POST_AUTH_COOKIE,
  afterOnboardingPath,
  rememberPostAuthPath,
  takePostAuthPath,
} from "@/lib/auth/post-auth-path";

/** A cookie jar that behaves like document.cookie for one cookie. */
function jar() {
  let stored = "";
  return {
    get cookie() {
      return stored;
    },
    set cookie(value: string) {
      const [pair] = value.split(";");
      const [name, v] = [
        pair.slice(0, pair.indexOf("=")),
        pair.slice(pair.indexOf("=") + 1),
      ];
      stored = /Max-Age=0/.test(value) ? "" : `${name}=${v}`;
    },
  };
}

const LINK = "/settings?section=billing&checkout=pro-year";

describe("post-auth path (deep link across sign-up detours)", () => {
  it("keeps the exact URL, params included, and hands it back once", () => {
    const j = jar();
    rememberPostAuthPath(LINK, j);

    expect(j.cookie.startsWith(`${POST_AUTH_COOKIE}=`)).toBe(true);
    expect(takePostAuthPath(j)).toBe(LINK);
    expect(takePostAuthPath(j)).toBeNull();
  });

  it("keeps lifetime and month links too", () => {
    for (const link of [
      "/settings?section=billing&checkout=lifetime",
      "/settings?section=billing&checkout=pro-month",
    ]) {
      const j = jar();
      rememberPostAuthPath(link, j);
      expect(takePostAuthPath(j)).toBe(link);
    }
  });

  it("does not keep the default, auth pages or non-local URLs", () => {
    for (const value of [
      undefined,
      "/",
      "/auth/signin?callbackUrl=%2Ftoday",
      "/setup",
      "/start",
      "/start?step=gift",
      "/api/auth/signout",
      "/oauth/logout",
      "/oauth/logout?post_logout_redirect_uri=x",
      "https://evil.example/settings",
      "//evil.example",
    ]) {
      const j = jar();
      rememberPostAuthPath(value, j);
      expect(takePostAuthPath(j)).toBeNull();
    }
  });

  it("refuses a tampered cookie that is not a local path", () => {
    const j = jar();
    j.cookie = `${POST_AUTH_COOKIE}=${encodeURIComponent("https://evil.example")}`;
    expect(takePostAuthPath(j)).toBeNull();
  });
});

describe("after email confirmation", () => {
  it("goes to the remembered link, with the confirmed notice on Settings", () => {
    expect(confirmedNext(LINK)).toBe(`${LINK}&emailVerification=verified`);
    expect(confirmedNext("/today")).toBe("/today");
  });

  it("falls back to Settings when nothing was remembered", () => {
    expect(confirmedNext(null)).toBe("/settings?emailVerification=verified");
  });
});

describe("when onboarding ends", () => {
  const WEEK = "/calendar?date=2027-01-04&week=2027-01-04";
  const end = (link: string | null, paid = false) => {
    const j = jar();
    rememberPostAuthPath(link, j);
    const to = afterOnboardingPath(WEEK, { paid }, j);
    // Taken once: a later sign-in in this browser is not sent there again.
    expect(takePostAuthPath(j)).toBeNull();
    return to;
  };

  it.each([
    ["the Pro buy link", "/settings?section=billing&checkout=pro-year"],
    ["the monthly buy link", "/settings?section=billing&checkout=pro-month"],
    ["the Lifetime buy link", "/settings?section=billing&checkout=lifetime"],
    ["connecting an AI", "/connections#ai"],
    ["an invitation", "/invite/abc123"],
    ["a link from a mail", "/tasks?task=t1"],
    ["the consent page of an AI app", "/oauth/authorize?client_id=c&state=s"],
  ])("goes to %s", (_name, link) => {
    expect(end(link)).toBe(link);
  });

  it("opens the week when nothing was remembered", () => {
    expect(end(null)).toBe(WEEK);
  });

  it.each(["/", "/today", "/calendar", "/start?step=gift", "/setup"])(
    "opens the week instead of %s, which is no destination of its own",
    (link) => {
      expect(end(link)).toBe(WEEK);
    }
  );

  it("does not ask to pay again after paying inside onboarding", () => {
    expect(end("/settings?section=billing&checkout=pro-year", true)).toBe(WEEK);
    expect(end("/connections#ai", true)).toBe("/connections#ai");
  });

  it.each([
    "https://evil.example/settings",
    "//evil.example",
    "/\\evil.example",
    "/\t/evil.example",
    "/..//evil.example",
    "javascript:alert(1)",
  ])("never leaves Needt for %j, even from a tampered cookie", (bad) => {
    const j = jar();
    j.cookie = `${POST_AUTH_COOKIE}=${encodeURIComponent(bad)}`;
    expect(afterOnboardingPath(WEEK, {}, j)).toBe(WEEK);
  });
});

describe("confirming the address in the middle of onboarding", () => {
  const GIFT = "/start?step=gift&from=confirm";

  it("finishes onboarding first when the link is a screen of the app", () => {
    expect(confirmedNext("/connections#ai", GIFT)).toBe(GIFT);
    expect(confirmedNext("/agents?tab=agents", GIFT)).toBe(GIFT);
  });

  it("goes there at once when onboarding is over", () => {
    expect(confirmedNext("/connections#ai", null)).toBe("/connections#ai");
  });

  it("still opens a buy link and an invitation at once", () => {
    expect(confirmedNext(LINK, GIFT)).toBe(
      `${LINK}&emailVerification=verified`
    );
    expect(confirmedNext("/invite/abc123", GIFT)).toBe("/invite/abc123");
  });
});
