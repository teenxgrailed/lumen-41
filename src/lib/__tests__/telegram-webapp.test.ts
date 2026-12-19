import { createHmac } from "crypto";

import { verifyTelegramInitData } from "@/lib/auth/telegram-webapp";
import { initDataFromFragment } from "@/lib/auth/telegram-webapp-shape";

const TOKEN = "123456:test-bot-token";
const NOW_S = 1_766_150_000;
const NOW_MS = NOW_S * 1000;

/** initData signed the way Telegram signs it. */
function sign(fields: Record<string, string>, token = TOKEN): string {
  const check = Object.entries(fields)
    .map(([k, v]) => `${k}=${v}`)
    .sort()
    .join("\n");
  // Telegram's public label, not a secret.
  // nosemgrep: javascript.lang.security.audit.hardcoded-hmac-key.hardcoded-hmac-key
  const secret = createHmac("sha256", "WebAppData").update(token).digest();
  const hash = createHmac("sha256", secret).update(check).digest("hex");
  return new URLSearchParams({ ...fields, hash }).toString();
}

const fields = (authDate = NOW_S - 60) => ({
  auth_date: String(authDate),
  query_id: "AAH-test",
  user: JSON.stringify({ id: 987654321, first_name: "Max" }),
});

describe("verifyTelegramInitData", () => {
  it("accepts initData signed with the bot token", () => {
    expect(verifyTelegramInitData(sign(fields()), TOKEN, NOW_MS)).toEqual({
      telegramUserId: "987654321",
    });
  });

  it("refuses initData whose fields were changed after signing", () => {
    const good = new URLSearchParams(sign(fields()));
    good.set("user", JSON.stringify({ id: 111, first_name: "Max" }));
    expect(verifyTelegramInitData(good.toString(), TOKEN, NOW_MS)).toBeNull();
  });

  it("refuses initData signed with another bot's token", () => {
    expect(
      verifyTelegramInitData(sign(fields(), "999:other"), TOKEN, NOW_MS)
    ).toBeNull();
  });

  it("refuses initData older than a day", () => {
    const old = sign(fields(NOW_S - 24 * 60 * 60 - 1));
    expect(verifyTelegramInitData(old, TOKEN, NOW_MS)).toBeNull();
  });

  it("refuses a missing or malformed hash and empty input", () => {
    const noHash = new URLSearchParams(sign(fields()));
    noHash.delete("hash");
    expect(verifyTelegramInitData(noHash.toString(), TOKEN, NOW_MS)).toBeNull();
    expect(verifyTelegramInitData("", TOKEN, NOW_MS)).toBeNull();
    expect(verifyTelegramInitData("hash=zz", TOKEN, NOW_MS)).toBeNull();
  });
});

describe("initDataFromFragment", () => {
  it("reads tgWebAppData from the fragment Telegram opens the page with", () => {
    const data = sign(fields());
    const hash = `#tgWebAppData=${encodeURIComponent(data)}&tgWebAppVersion=8.0`;
    const read = initDataFromFragment(hash);
    expect(read).toBe(data);
    expect(verifyTelegramInitData(read!, TOKEN, NOW_MS)).not.toBeNull();
  });

  it("is null without it", () => {
    expect(initDataFromFragment("#foo=1")).toBeNull();
  });
});
