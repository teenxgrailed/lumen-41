/**
 * That a code is on its way, for this tab only. Reading the mail means leaving
 * the page; a phone then often drops the tab and loads it again, and the
 * person held a code with nowhere to type it. The code itself is never kept.
 */
import { newDate } from "@/lib/date-utils";

const KEY = "needt-code-sent";
/** As long as the code works (EMAIL_CODE_TTL_MINUTES). */
const TTL_MS = 10 * 60 * 1000;

export interface SentCode {
  email: string;
  signup: boolean;
  ageChecked: boolean;
  /** When it was mailed, in ms. */
  at: number;
}

export function rememberSentCode(sent: Omit<SentCode, "at">) {
  try {
    sessionStorage.setItem(
      KEY,
      JSON.stringify({ ...sent, at: newDate().getTime() })
    );
  } catch {
    /* blocked storage: a reload asks for the address again */
  }
}

export function readSentCode(): SentCode | null {
  try {
    const d = JSON.parse(
      sessionStorage.getItem(KEY) ?? "null"
    ) as Partial<SentCode> | null;
    if (typeof d?.email !== "string" || typeof d.at !== "number") return null;
    const age = newDate().getTime() - d.at;
    if (age < 0 || age >= TTL_MS) {
      forgetSentCode();
      return null;
    }
    return {
      email: d.email,
      at: d.at,
      signup: d.signup === true,
      ageChecked: d.ageChecked === true,
    };
  } catch {
    return null;
  }
}

export function forgetSentCode() {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    /* nothing was written either */
  }
}
