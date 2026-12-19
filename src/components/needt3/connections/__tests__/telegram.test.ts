import {
  botHandle,
  clock,
  formatCode,
  msLeft,
  sendLine,
  telegramShown,
} from "../telegram";

describe("link code helpers", () => {
  it("groups six digits in threes", () => {
    expect(formatCode("483920")).toBe("483 920");
    expect(formatCode("483 920")).toBe("483 920");
    expect(formatCode("12")).toBe("12");
  });
  it("reads the clock down to the second, rounding up", () => {
    expect(clock(581_000)).toBe("9:41");
    expect(clock(600_000)).toBe("10:00");
    expect(clock(100)).toBe("0:01");
    expect(clock(0)).toBe("0:00");
    expect(clock(-5)).toBe("0:00");
  });
  it("never reports negative time left", () => {
    const end = "2026-12-19T10:10:00.000Z";
    const t = Date.parse("2026-12-19T10:00:19.000Z");
    expect(msLeft(end, t)).toBe(581_000);
    expect(msLeft(end, Date.parse(end) + 5)).toBe(0);
    expect(msLeft("nonsense", t)).toBe(0);
  });
  it("names the bot from the deep link", () => {
    expect(botHandle("https://t.me/needt_bot?start=483920")).toBe("@needt_bot");
    expect(botHandle(null)).toBeNull();
    expect(botHandle("https://example.com/needt_bot")).toBeNull();
    expect(botHandle("not a url")).toBeNull();
    expect(sendLine("https://t.me/needt_bot?start=1")).toBe(
      "Or send these 6 digits to @needt_bot"
    );
    expect(sendLine(null)).toBe("Or send these 6 digits to the Needt bot");
  });
});

describe("telegramShown", () => {
  const all = { q: "", chip: "all", show: "all" as const };
  it("is hidden when the server does not list Telegram", () => {
    expect(telegramShown(null, all)).toBe(false);
  });
  it("follows the Connected / All segment", () => {
    expect(
      telegramShown({ linked: false }, { ...all, show: "connected" })
    ).toBe(false);
    expect(telegramShown({ linked: true }, { ...all, show: "connected" })).toBe(
      true
    );
  });
  it("sits on the Mail & chat chip only", () => {
    expect(telegramShown({ linked: false }, { ...all, chip: "mail" })).toBe(
      true
    );
    expect(telegramShown({ linked: false }, { ...all, chip: "cal" })).toBe(
      false
    );
  });
  it("a search for its name ignores the chip and Connected / All", () => {
    const f = { q: "tele", chip: "cal", show: "connected" as const };
    expect(telegramShown({ linked: false }, f)).toBe(true);
    expect(telegramShown({ linked: false }, { ...f, q: "notion" })).toBe(false);
  });
  it("answers a search for its name", () => {
    expect(telegramShown({ linked: false }, { ...all, q: "teleg" })).toBe(true);
    expect(telegramShown({ linked: false }, { ...all, q: "notion" })).toBe(
      false
    );
  });
});
