import { NextRequest, NextResponse } from "next/server";

import { passwordSchema } from "@/lib/auth/password-schema";
import { isSigningUpSession } from "@/lib/auth/signing-up-session";
import { confirmEmailVerification } from "@/lib/email/email-verification";
import { logger } from "@/lib/logger";
import { afterConfirmPath } from "@/lib/onboarding/entry";

const LOG_SOURCE = "EmailVerificationConfirmAPI";

/* Same rule as sign-up and the reset-password route. */
const newPasswordSchema = passwordSchema;

export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as {
    email?: unknown;
    token?: unknown;
    newPassword?: unknown;
  } | null;
  const email = typeof body?.email === "string" ? body.email : "";
  const token = typeof body?.token === "string" ? body.token : "";
  if (!email || !token) {
    return NextResponse.json({ status: "invalid" }, { status: 400 });
  }
  let newPassword: string | undefined;
  if (body?.newPassword !== undefined) {
    const parsed = newPasswordSchema.safeParse(body.newPassword);
    if (!parsed.success) {
      return NextResponse.json({ status: "weak_password" }, { status: 400 });
    }
    newPassword = parsed.data;
  }

  try {
    const sameSession = await isSigningUpSession(request, email);
    const result = await confirmEmailVerification({
      email,
      token,
      newPassword,
      sameSession,
    });
    if (result.status !== "verified") return NextResponse.json(result);
    /* The address is confirmed either way: a failed read only loses the way
       back into onboarding. */
    const next = await afterConfirmPath(email, sameSession).catch(
      async (error) => {
        await logger.warn(
          "Could not read where to go after confirming",
          { error: error instanceof Error ? error.message : "Unknown error" },
          LOG_SOURCE
        );
        return null;
      }
    );
    return NextResponse.json(next ? { ...result, next } : result);
  } catch (error) {
    await logger.error(
      "Email verification confirmation failed",
      { error: error instanceof Error ? error.message : "Unknown error" },
      LOG_SOURCE
    );
    return NextResponse.json({ status: "error" }, { status: 500 });
  }
}
