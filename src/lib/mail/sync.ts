import { MailProvider } from "@prisma/client";

import {
  getMailAccountForSync,
  persistMailMessages,
  setMailAccountError,
} from "@/lib/mail-db";
import { syncGmail, syncImap, syncOutlookMail } from "@/lib/mail/providers";
import { MicrosoftSignInUnavailableError } from "@/lib/microsoft-unavailable";

export async function syncMailAccount(accountId: string): Promise<void> {
  const account = await getMailAccountForSync(accountId);
  if (!account || account.status === "DISCONNECTED") return;
  // Paused until the person reconnects; a leftover repeat job must not retry.
  if (account.syncPausedAt) return;
  try {
    const result =
      account.provider === MailProvider.GMAIL
        ? await syncGmail(account)
        : account.provider === MailProvider.OUTLOOK
          ? await syncOutlookMail(account)
          : await syncImap(account);
    await persistMailMessages({
      accountId,
      ...result,
    });
  } catch (error) {
    // A passing Microsoft failure is retried; it must not ask for a reconnect.
    if (!(error instanceof MicrosoftSignInUnavailableError)) {
      await setMailAccountError(accountId);
    }
    throw error;
  }
}
