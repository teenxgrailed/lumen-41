import { strings } from "./strings";

/** The server settings of an IMAP mailbox; the password never leaves the server. */
export interface ImapSettings {
  host: string;
  port: number;
  secure: boolean;
  username: string;
}

/**
 * Why another mailbox does not fit the plan, or null to go on. Asked before
 * the form opens; if the question cannot be answered the form opens anyway,
 * since saving is checked again.
 */
export async function mailboxRefusal(
  address?: string | null
): Promise<string | null> {
  try {
    const res = await fetch(
      "/api/mail/accounts/entitlement" +
        (address ? `?address=${encodeURIComponent(address)}` : "")
    );
    if (!res.ok) return null;
    const { allowed, limit } = (await res.json()) as {
      allowed?: boolean;
      limit?: number | null;
    };
    if (allowed !== false) return null;
    return limit ? strings.imapLimit(limit) : strings.imapPro;
  } catch {
    return null;
  }
}

/** Providers whose settings are published, by the address's domain. */
const PRESETS: Record<string, { host: string; localUsername?: boolean }> = {
  // support.apple.com/102525: the user name is usually the part before "@".
  "icloud.com": { host: "imap.mail.me.com", localUsername: true },
  "me.com": { host: "imap.mail.me.com", localUsername: true },
  "mac.com": { host: "imap.mail.me.com", localUsername: true },
  "fastmail.com": { host: "imap.fastmail.com" },
  "fastmail.fm": { host: "imap.fastmail.com" },
};

/** What the form can fill in from an address: server and user name. */
export function imapGuess(address: string) {
  const [local = "", domain = ""] = address.trim().split("@");
  const preset = PRESETS[domain.toLowerCase()];
  return {
    host: preset?.host ?? "",
    username: preset?.localUsername ? local : address.trim(),
    hostHint: domain ? `imap.${domain.toLowerCase()}` : "imap.example.com",
  };
}
