import { signOut } from "next-auth/react";

import { releaseNativePushToken } from "@/lib/needt3/hooks/push";
import { notify } from "@/lib/notifications";
import {
  canReachNeedt,
  prepareNeedtSignOut,
  sendSavedChanges,
} from "@/lib/pwa/offline-client";

/**
 * Every sign-out control goes through here, so none of them can leave the
 * account's data behind in the browser: the iOS app's push token is released,
 * offline changes get a short chance to sync, then user-scoped storage and the
 * offline cache are cleared, and only then is the session ended.
 *
 * Without the server nobody can be signed out, so nothing is cleared either.
 * Changes that could not be sent are lost only when the person says so.
 * Resolves to false when it refused, so the caller can leave its busy state.
 */
export async function signOutOfNeedt(
  callbackUrl = "/auth/signin",
  { losingChanges = false }: { losingChanges?: boolean } = {}
): Promise<boolean> {
  if (!(await canReachNeedt())) {
    notify.error("You are still signed in", {
      description: "Needt could not be reached. Try again when you're online.",
      dedupeKey: "sign-out",
    });
    return false;
  }
  if (!losingChanges && !(await sendSavedChanges())) {
    notify.warning("Some changes are only on this device", {
      description: "They were made offline and will be lost if you sign out.",
      dedupeKey: "sign-out",
      action: {
        label: "Sign out anyway",
        onClick: () =>
          void signOutOfNeedt(callbackUrl, { losingChanges: true }),
      },
    });
    return false;
  }
  await releaseNativePushToken();
  await prepareNeedtSignOut();
  await signOut({ callbackUrl });
  return true;
}

/**
 * The same sign-out, without NextAuth's redirect: the caller goes on by
 * itself, so it can follow an address NextAuth would refuse as foreign (the
 * post-logout address of a first-party app). Rejects when signing out fails,
 * and then nothing was cleared.
 */
export async function endNeedtSession() {
  if (!(await canReachNeedt())) throw new Error("Needt could not be reached");
  await releaseNativePushToken();
  await prepareNeedtSignOut();
  await signOut({ redirect: false });
}
