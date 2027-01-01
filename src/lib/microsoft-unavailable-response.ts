import { NextResponse } from "next/server";

import { MicrosoftSignInUnavailableError } from "@/lib/microsoft-unavailable";

/** The answer to a person's request that met a passing failure, else null. */
export function microsoftUnavailableResponse(error: unknown) {
  if (!(error instanceof MicrosoftSignInUnavailableError)) return null;
  const text =
    "Microsoft is not answering right now. Nothing changed; try again in a minute.";
  return NextResponse.json(
    { error: text, message: text },
    { status: 503, headers: { "Retry-After": "60" } }
  );
}
