import { getServerSession } from "next-auth/next";
import { redirect } from "next/navigation";

import SignInPage from "@/app/auth/signin/page";

/*
 * The add-email link and form send a person to sign-in when the session they
 * hold was refused (revoked, deactivated, too old). The page used to bounce
 * anyone with a session straight back to where they came from, which is the
 * link again: a loop. `reauth=1` shows the form instead.
 */
jest.mock("@/styles/auth-entry.css", () => ({}));
jest.mock("next-auth/next", () => ({ getServerSession: jest.fn() }));
jest.mock("next/navigation", () => ({
  redirect: jest.fn((to: string) => {
    throw new Error(`REDIRECT ${to}`);
  }),
}));
jest.mock("@/lib/auth/auth-options", () => ({
  getAuthOptions: jest.fn(async () => ({
    providers: [{ id: "google" }, { id: "credentials" }],
  })),
}));
jest.mock("@/lib/auth/signups", () => ({ areSignupsOpen: async () => true }));
jest.mock("@/lib/auth/public-signup", () => ({
  isPublicSignupEnabled: async () => false,
}));
jest.mock("@/components/needt3/auth/SignInRoute", () => ({
  V3SignInRoute: () => null,
}));
jest.mock("@/lib/needt3/request-phone-ui", () => ({
  requestPhoneUi: async () => ({ initialUi: "desktop", uiForced: false }),
}));

const LINK = "/auth/confirm-email?email=a%40b.co&token=t&add=1";
const render = (params: Record<string, string>) =>
  SignInPage({ searchParams: Promise.resolve(params) });

it("hands the page the sign-in buttons and whether sign-up is open", async () => {
  jest.mocked(getServerSession).mockResolvedValue(null);
  const element = (await render({})) as {
    props: { providerIds: string[]; signupOpen: boolean };
  };
  expect(element.props.providerIds).toEqual(["google", "credentials"]);
  expect(element.props.signupOpen).toBe(false);
});

beforeEach(() => {
  jest.clearAllMocks();
  jest
    .mocked(getServerSession)
    .mockResolvedValue({ user: { id: "x-user" } } as never);
});

describe("the sign-in page with a session the browser still holds", () => {
  it("sends a normal visit back to where it was going", async () => {
    await expect(render({ callbackUrl: LINK })).rejects.toThrow(
      `REDIRECT ${LINK}`
    );
  });

  it("shows the form for reauth=1, whatever the session says, and keeps the way back", async () => {
    const element = (await render({ callbackUrl: LINK, reauth: "1" })) as {
      props: { callbackUrl: string };
    };
    expect(redirect).not.toHaveBeenCalled();
    expect(element.props.callbackUrl).toBe(LINK);
  });
});
