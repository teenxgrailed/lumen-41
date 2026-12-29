import { z } from "zod";

const emailSchema = z.string().trim().toLowerCase().email().max(254);

/** The normalised address, or null when what was typed is not an email. */
export function parseTypedEmail(value: unknown): string | null {
  const parsed = emailSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}
