/**
 * @jest-environment jsdom
 *
 * Back from the confirmation link in a new tab: /start reads the answers this
 * browser kept for that account, asks again when there are none, and never
 * writes the opening defaults over saved answers. Nothing is sent to the
 * server for an account that has not confirmed its address.
 */
import { act } from "react";

import { signIn } from "next-auth/react";

import { afterOnboardingPath } from "@/lib/auth/post-auth-path";
import { openingAnswers } from "@/lib/onboarding/answers";
import { clearUserScopedStorage } from "@/lib/pwa/offline-client";

import {
  commitWeek,
  emailVerified,
  fetchSavedAnswers,
  registerEmail,
  saveAnswersRemote,
  startGift,
} from "../ob3-api";
import { stepFromAddress } from "../ob3-steps";
import {
  SESSION,
  createByEmail,
  host,
  lineBox,
  mount as open,
  press,
  step,
  tap,
  unmount,
} from "./ob3-harness";

jest.mock("@/styles/onboarding/ob3-desk.css", () => ({}));
jest.mock("@/styles/onboarding/ob3.css", () => ({}));
jest.mock("@/styles/onboarding-entry.css", () => ({}));
jest.mock("@/lib/needt3/fonts", () => ({ V3_FONT_CLASSES: "" }));
jest.mock("next-auth/react", () => ({ signIn: jest.fn(async () => ({})) }));
jest.mock("@/lib/auth/post-auth-path", () => ({
  afterOnboardingPath: jest.fn(() => "#asked-for"),
}));
jest.mock("../WarmApp", () => ({ WarmApp: () => null }));
jest.mock("../Ob3Sky", () => ({ Ob3Sky: () => null }));
jest.mock("../ob3-api", () => jest.requireActual("./ob3-api-mock").apiMock());

const MINE = {
  ...openingAnswers(),
  areas: ["work"],
  own: [
    {
      id: "own1",
      area: "home",
      title: "Call the landlord",
      minutes: 30,
      rep: 1,
      day: null,
      time: null,
      line: "Call the landlord",
    },
  ],
};
const DAY = 24 * 60 * 60 * 1000;

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(fetchSavedAnswers).mockReset().mockResolvedValue(null);
  jest
    .mocked(commitWeek)
    .mockReset()
    .mockImplementation(() => new Promise(() => undefined));
  jest
    .mocked(emailVerified)
    .mockReset()
    .mockResolvedValue(false as never);
  window.sessionStorage.clear();
  window.localStorage.clear();
  window.history.replaceState(null, "", "/start?step=opening&from=confirm");
});

afterEach(() => {
  unmount();
  jest.useRealTimers();
  window.history.replaceState(null, "", "/");
});

/** As the page does it: the address's step, old names mapped. */
const mount = (address = "opening", session: typeof SESSION | null = SESSION) =>
  open(stepFromAddress(address), session);

/** What another tab of this browser left behind. */
const keep = (over: { email?: string; expires?: number } = {}) =>
  window.localStorage.setItem(
    "ob3-draft-owned",
    JSON.stringify({
      a: MINE,
      email: "A@Example.com",
      expires: Date.now() + DAY,
      ...over,
    })
  );

const kept = () =>
  JSON.parse(window.localStorage.getItem("ob3-draft-owned") ?? "null");

/** Nothing to plan from: the first screen again, and nothing written. */
const asksTheTask = () => {
  expect(step()).toBe("tasks");
  expect(lineBox().value).toBe("");
  expect(saveAnswersRemote).not.toHaveBeenCalled();
  expect(commitWeek).not.toHaveBeenCalled();
  expect(startGift).not.toHaveBeenCalled();
};

it("a new tab writes this account's week: gift first, then the commit", async () => {
  keep();
  const order: string[] = [];
  jest.mocked(startGift).mockImplementationOnce(async () => {
    order.push("gift");
    return { started: true, endsAt: "2099-01-01T00:00:00.000Z" };
  });
  jest.mocked(commitWeek).mockImplementationOnce((async () => {
    order.push("week");
    return { tasks: 1 };
  }) as never);
  await mount();
  expect(fetchSavedAnswers).not.toHaveBeenCalled();
  expect(saveAnswersRemote).toHaveBeenCalledWith(MINE);
  expect(order).toEqual(["gift", "week"]);
  expect(commitWeek).toHaveBeenCalledWith(MINE);
  expect(host.textContent).toContain("Writing 1 task");
  expect(host.textContent).toContain("Gift on: Pro until");
});

it("a gift that could not be asked for does not cost the week", async () => {
  keep();
  jest.mocked(startGift).mockRejectedValueOnce(new Error("No connection"));
  await mount();
  expect(commitWeek).toHaveBeenCalledWith(MINE);
});

it("a lost network at the end: Try again writes the week", async () => {
  jest.useFakeTimers();
  keep();
  jest
    .mocked(commitWeek)
    .mockRejectedValueOnce(new Error("No connection."))
    .mockResolvedValue({ tasks: 1 } as never);
  await mount();
  expect(host.querySelector('[role="alert"]')?.textContent).toBe(
    "No connection."
  );
  expect(kept()).not.toBeNull();
  await tap("Try again");
  await act(async () => {
    await jest.advanceTimersByTimeAsync(2000);
  });
  expect(commitWeek).toHaveBeenCalledTimes(2);
  expect(startGift).toHaveBeenCalledTimes(1);
  expect(window.location.hash).toBe("#asked-for");
});

it.each([
  ["no draft", () => undefined],
  ["another account's draft", () => keep({ email: "b@example.com" })],
  ["a draft older than a day", () => keep({ expires: Date.now() - 1 })],
  [
    "an unreadable draft",
    () => window.localStorage.setItem("ob3-draft-owned", "{not json"),
  ],
])("with %s it asks for the task and writes nothing", async (_n, arrange) => {
  arrange();
  await mount();
  asksTheTask();
});

it("an unreadable draft leaves the server's answers as they are", async () => {
  window.localStorage.setItem("ob3-draft-owned", "{not json");
  jest.mocked(fetchSavedAnswers).mockResolvedValue(MINE as never);
  await mount();
  expect(saveAnswersRemote).toHaveBeenCalledTimes(1);
  expect(saveAnswersRemote).toHaveBeenCalledWith(MINE);
});

it("never saves the opening defaults, on any way in", async () => {
  window.history.replaceState(null, "", "/start?step=opening");
  await mount();
  expect(saveAnswersRemote).not.toHaveBeenCalled();
});

it("this tab's own answers win over the kept ones", async () => {
  keep();
  const tab = { ...MINE, areas: ["home"] };
  window.sessionStorage.setItem("ob3-draft", JSON.stringify({ a: tab }));
  await mount();
  expect(saveAnswersRemote).toHaveBeenCalledWith(tab);
});

/** Creates an account by email on the account step, as a visitor. */
async function signUp(a: typeof MINE) {
  window.history.replaceState(null, "", "/start?step=account");
  window.sessionStorage.setItem("ob3-draft", JSON.stringify({ a }));
  await mount("account", null);
  expect(kept()).toBeNull();
  await createByEmail();
}

it("signing up by email keeps the answers in the browser only", async () => {
  await signUp(MINE);

  expect(signIn).toHaveBeenCalled();
  expect(registerEmail).toHaveBeenCalledWith(
    "a@example.com",
    "long enough",
    "",
    true
  );
  expect(saveAnswersRemote).not.toHaveBeenCalled();
  expect(kept()).toMatchObject({ email: "a@example.com", a: MINE });
  expect(kept().expires).toBeGreaterThan(Date.now() + DAY - 60_000);
  expect(kept().expires).toBeLessThanOrEqual(Date.now() + DAY);

  /* The link opens a new tab: it has no draft of its own. */
  unmount();
  window.sessionStorage.clear();
  window.history.replaceState(null, "", "/start?step=opening&from=confirm");
  await mount();
  expect(commitWeek).toHaveBeenCalledWith(MINE);
});

it("signing up with every default still keeps them for the mail link", async () => {
  await signUp(openingAnswers() as typeof MINE);
  expect(kept()).toMatchObject({
    email: "a@example.com",
    a: openingAnswers(),
  });

  unmount();
  window.sessionStorage.clear();
  window.history.replaceState(null, "", "/start?step=opening&from=confirm");
  await mount();
  expect(step()).toBe("opening");
  expect(saveAnswersRemote).not.toHaveBeenCalled();
});

it("kept defaults give way to answers saved on the server", async () => {
  keep();
  window.localStorage.setItem(
    "ob3-draft-owned",
    JSON.stringify({ ...kept(), a: openingAnswers() })
  );
  jest.mocked(fetchSavedAnswers).mockResolvedValue(MINE as never);
  await mount();
  expect(saveAnswersRemote).toHaveBeenCalledWith(MINE);
});

it("writing the week removes the kept answers", async () => {
  keep();
  jest.mocked(commitWeek).mockResolvedValue({ tasks: 1 } as never);
  await mount();
  expect(commitWeek).toHaveBeenCalledWith(MINE);
  expect(kept()).toBeNull();
});

it("sign-out removes the kept answers", () => {
  keep();
  clearUserScopedStorage(window.localStorage);
  expect(kept()).toBeNull();
});

it("a failed read of the saved answers asks to try again, not defaults", async () => {
  window.localStorage.setItem(
    "ob3-draft-owned",
    JSON.stringify({
      a: openingAnswers(),
      email: SESSION.email,
      expires: Date.now() + DAY,
    })
  );
  jest.mocked(fetchSavedAnswers).mockRejectedValueOnce(new Error("offline"));
  jest.mocked(fetchSavedAnswers).mockResolvedValue(MINE as never);
  await mount();

  expect(host.textContent).toMatch(/Could not read your saved answers/);
  expect(host.textContent).not.toMatch(/Continue/);
  await press("Enter");
  expect(saveAnswersRemote).not.toHaveBeenCalled();
  expect(commitWeek).not.toHaveBeenCalled();

  await tap("Try again");
  expect(host.textContent).not.toMatch(/Could not read your saved answers/);
  expect(commitWeek).toHaveBeenCalledWith(MINE);
});

const refused = (status: number) =>
  Object.assign(new Error("refused"), { status });

it("signed out in another tab: a failed read goes to sign in and back", async () => {
  keep();
  window.localStorage.setItem(
    "ob3-draft-owned",
    JSON.stringify({ ...kept(), a: openingAnswers() })
  );
  jest.mocked(fetchSavedAnswers).mockRejectedValue(refused(401));
  const real = Object.getOwnPropertyDescriptor(window, "location")!;
  const assign = jest.fn();
  Object.defineProperty(window, "location", {
    configurable: true,
    value: {
      pathname: "/start",
      search: "?step=opening&from=confirm",
      assign,
    },
  });
  try {
    await mount();
  } finally {
    Object.defineProperty(window, "location", real);
  }
  expect(assign).toHaveBeenCalledWith(
    "/auth/signin?callbackUrl=%2Fstart%3Fstep%3Dopening%26from%3Dconfirm"
  );
  expect(kept()).toMatchObject({ a: openingAnswers() });
  expect(saveAnswersRemote).not.toHaveBeenCalled();
});

it("address not confirmed: a failed read goes to the confirm step, then reads again", async () => {
  jest.useFakeTimers();
  jest.mocked(fetchSavedAnswers).mockRejectedValueOnce(refused(403));
  jest.mocked(fetchSavedAnswers).mockResolvedValue(MINE as never);
  await mount();
  expect(host.textContent).toMatch(/Waiting for your link/);
  expect(host.textContent).not.toMatch(/Could not read/);
  expect(saveAnswersRemote).not.toHaveBeenCalled();

  jest.mocked(emailVerified).mockResolvedValue(true as never);
  await act(async () => {
    await jest.advanceTimersByTimeAsync(5000);
  });
  expect(fetchSavedAnswers).toHaveBeenCalledTimes(2);
  expect(saveAnswersRemote).toHaveBeenCalledWith(MINE);
  expect(commitWeek).toHaveBeenCalledWith(MINE);
});

/** Writes the week and waits for the page to move on. */
const finish = async (result: object = {}) => {
  jest.useFakeTimers();
  keep();
  jest.mocked(commitWeek).mockResolvedValue(result as never);
  await mount(
    new URLSearchParams(window.location.search).get("step") ?? "opening"
  );
  await act(async () => {
    await jest.advanceTimersByTimeAsync(4000);
  });
};

it("ends on Home, through the link that brought the person here", async () => {
  await finish({ opensOn: "2027-01-05", offerAi: true });
  expect(afterOnboardingPath).toHaveBeenCalledWith("/today", { paid: false });
  expect(window.location.hash).toBe("#asked-for");
});

it("the confirmation mail's old address still writes the week", async () => {
  window.history.replaceState(null, "", "/start?step=plans&from=confirm");
  await finish();
  expect(commitWeek).toHaveBeenCalledWith(MINE);
  expect(afterOnboardingPath).toHaveBeenCalledWith("/today", { paid: false });
});

it("back from a checkout opened before the change: paid, and on to Home", async () => {
  window.history.replaceState(null, "", "/start?step=card&billing=success");
  await finish();
  expect(commitWeek).toHaveBeenCalledWith(MINE);
  expect(afterOnboardingPath).toHaveBeenCalledWith("/today", { paid: true });
});

it("the old reminders address is the days screen, for somebody with answers", async () => {
  window.history.replaceState(null, "", "/start?step=notify");
  await mount("notify", SESSION);
  expect(step()).toBe("tasks"); // nothing said yet: from the beginning
  expect(stepFromAddress("notify")).toBe("days");
});
