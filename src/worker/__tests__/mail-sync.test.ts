/** @jest-environment node */
import {
  describeFailedJob,
  processMailSyncJob,
  shouldReportFailure,
} from "@/worker/mail-sync";
import { type Job, UnrecoverableError } from "bullmq";

import { sanitizeLogMetadata } from "@/lib/logger/sanitize";
import {
  getMailAccountSyncError,
  pauseMailAccountSync,
  recordMailSyncError,
} from "@/lib/mail-db";
import { syncMailAccount } from "@/lib/mail/sync";
import {
  MailAuthError,
  MailTokenUnavailableError,
} from "@/lib/mail/sync-failure";
import { logger } from "@/lib/logger";
import {
  isMailSyncCoolingDown,
  startMailSyncCooldown,
} from "@/lib/mail/rate-limit-cooldown";
import { removeMailSyncSchedule } from "@/lib/queue/enqueue";

jest.mock("@/lib/logger", () => ({
  logger: { warn: jest.fn(), info: jest.fn(), error: jest.fn() },
}));
jest.mock("@/lib/mail/imap-idle", () => ({
  ensureImapIdleWatcher: jest.fn(),
}));
jest.mock("@/lib/mail/rate-limit-cooldown", () => ({
  isMailSyncCoolingDown: jest.fn(),
  startMailSyncCooldown: jest.fn(),
}));
jest.mock("@/lib/mail/sync", () => ({ syncMailAccount: jest.fn() }));
jest.mock("@/lib/mail-db", () => ({
  getMailAccountSyncError: jest.fn(),
  pauseMailAccountSync: jest.fn(),
  recordMailSyncError: jest.fn(),
}));
jest.mock("@/lib/queue/enqueue", () => ({ removeMailSyncSchedule: jest.fn() }));

function job(attemptsMade = 0, attempts = 4) {
  return {
    id: "repeat:mail-sync-account-acc1:1",
    name: "sync-account",
    data: { accountId: "acc1" },
    attemptsMade,
    opts: { attempts },
  } as unknown as Job<{ accountId: string }>;
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(isMailSyncCoolingDown).mockResolvedValue(false);
  jest.mocked(startMailSyncCooldown).mockResolvedValue(600_000);
});

describe("provider rate limit", () => {
  const limited = (status: number, reason: string, retryAfterMs?: number) =>
    Object.assign(new Error(`Mail provider request failed (${status}).`), {
      name: "MailProviderError",
      status,
      reason,
      retryAfterMs,
    });

  it("403 rateLimitExceeded: cooldown started, warned once, no throw, no retry", async () => {
    jest
      .mocked(syncMailAccount)
      .mockRejectedValue(limited(403, "rateLimitExceeded", 90_000));
    await expect(processMailSyncJob(job())).resolves.toBeUndefined();
    expect(startMailSyncCooldown).toHaveBeenCalledWith("acc1", 90_000);
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.error).not.toHaveBeenCalled();
    expect(pauseMailAccountSync).not.toHaveBeenCalled();
    expect(removeMailSyncSchedule).not.toHaveBeenCalled();
  });

  it("429 is a rate limit too", async () => {
    jest.mocked(syncMailAccount).mockRejectedValue(limited(429, "x"));
    await expect(processMailSyncJob(job())).resolves.toBeUndefined();
    expect(startMailSyncCooldown).toHaveBeenCalledTimes(1);
  });

  it("a run inside the cooldown is skipped without touching the provider or logging", async () => {
    jest.mocked(isMailSyncCoolingDown).mockResolvedValue(true);
    await expect(processMailSyncJob(job())).resolves.toBeUndefined();
    expect(syncMailAccount).not.toHaveBeenCalled();
    expect(logger.warn).not.toHaveBeenCalled();
  });
});

describe("processMailSyncJob", () => {
  it("auth failure: no retry, account flagged, repeat job removed", async () => {
    jest
      .mocked(syncMailAccount)
      .mockRejectedValue(new Error("Bad: invalid_grant"));
    await expect(processMailSyncJob(job())).rejects.toBeInstanceOf(
      UnrecoverableError
    );
    expect(pauseMailAccountSync).toHaveBeenCalledWith("acc1", "auth");
    expect(removeMailSyncSchedule).toHaveBeenCalledWith("acc1");
  });

  it("treats a refused IMAP login and a 401 as auth", async () => {
    jest
      .mocked(syncMailAccount)
      .mockRejectedValueOnce(
        Object.assign(new Error("Command failed"), {
          authenticationFailed: true,
        })
      )
      .mockRejectedValueOnce(
        new MailAuthError("IMAP credentials are invalid.")
      );
    await expect(processMailSyncJob(job())).rejects.toBeInstanceOf(
      UnrecoverableError
    );
    await expect(processMailSyncJob(job())).rejects.toBeInstanceOf(
      UnrecoverableError
    );
    expect(pauseMailAccountSync).toHaveBeenCalledTimes(2);
  });

  it("transient error: rethrown for retry, nothing paused", async () => {
    const error = new Error("socket hang up");
    jest.mocked(syncMailAccount).mockRejectedValue(error);
    await expect(processMailSyncJob(job())).rejects.toBe(error);
    expect(pauseMailAccountSync).not.toHaveBeenCalled();
    expect(removeMailSyncSchedule).not.toHaveBeenCalled();
  });

  it("missing token: retried, noted on the last attempt, paused on the second run", async () => {
    jest
      .mocked(syncMailAccount)
      .mockRejectedValue(new MailTokenUnavailableError());
    await expect(processMailSyncJob(job(0))).rejects.not.toBeInstanceOf(
      UnrecoverableError
    );
    expect(recordMailSyncError).not.toHaveBeenCalled();

    jest.mocked(getMailAccountSyncError).mockResolvedValue(null);
    await expect(processMailSyncJob(job(3))).rejects.not.toBeInstanceOf(
      UnrecoverableError
    );
    expect(recordMailSyncError).toHaveBeenCalledWith(
      "acc1",
      "token_unavailable"
    );
    expect(pauseMailAccountSync).not.toHaveBeenCalled();

    jest.mocked(getMailAccountSyncError).mockResolvedValue("token_unavailable");
    await expect(processMailSyncJob(job(3))).rejects.toBeInstanceOf(
      UnrecoverableError
    );
    expect(pauseMailAccountSync).toHaveBeenCalledWith(
      "acc1",
      "token_unavailable"
    );
    expect(removeMailSyncSchedule).toHaveBeenCalledWith("acc1");
  });
});

describe("a request the provider refuses", () => {
  const refused = (status: number, reason?: string) =>
    Object.assign(new Error(`Mail provider request failed (${status}).`), {
      name: "MailProviderError",
      status,
      reason,
    });

  it("403 asks for a reconnect at once, with no retry", async () => {
    jest
      .mocked(syncMailAccount)
      .mockRejectedValue(refused(403, "insufficientPermissions"));
    await expect(processMailSyncJob(job(0))).rejects.toBeInstanceOf(
      UnrecoverableError
    );
    expect(pauseMailAccountSync).toHaveBeenCalledWith("acc1", "auth");
    expect(removeMailSyncSchedule).toHaveBeenCalledWith("acc1");
  });

  it("another 4xx is noted on the first run and paused on the second", async () => {
    jest.mocked(syncMailAccount).mockRejectedValue(refused(400));
    jest.mocked(getMailAccountSyncError).mockResolvedValue(null);
    await expect(processMailSyncJob(job(3))).rejects.not.toBeInstanceOf(
      UnrecoverableError
    );
    expect(recordMailSyncError).toHaveBeenCalledWith("acc1", "rejected");

    jest.mocked(getMailAccountSyncError).mockResolvedValue("rejected");
    await expect(processMailSyncJob(job(3))).rejects.toBeInstanceOf(
      UnrecoverableError
    );
    expect(pauseMailAccountSync).toHaveBeenCalledWith("acc1", "rejected");
  });

  it("500 stays retryable", async () => {
    jest.mocked(syncMailAccount).mockRejectedValue(refused(500));
    await expect(processMailSyncJob(job(3))).rejects.not.toBeInstanceOf(
      UnrecoverableError
    );
    expect(recordMailSyncError).not.toHaveBeenCalled();
    expect(pauseMailAccountSync).not.toHaveBeenCalled();
  });

  it.each([
    [429, undefined],
    [403, "userRateLimitExceeded"],
  ])("%s %s backs off, nothing recorded or paused", async (status, reason) => {
    jest.mocked(syncMailAccount).mockRejectedValue(refused(status, reason));
    await expect(processMailSyncJob(job(3))).resolves.toBeUndefined();
    expect(recordMailSyncError).not.toHaveBeenCalled();
    expect(pauseMailAccountSync).not.toHaveBeenCalled();
  });
});

describe("shouldReportFailure", () => {
  const error = new Error("x");
  const day = 24 * 60 * 60 * 1_000;

  it("reports a mail account once a day, after the last attempt", () => {
    expect(shouldReportFailure("mail-sync", job(1), error, 0)).toBe(false);
    expect(shouldReportFailure("mail-sync", job(4), error, 0)).toBe(true);
    expect(shouldReportFailure("mail-sync", job(4), error, 300_000)).toBe(
      false
    );
    expect(shouldReportFailure("mail-sync", job(4), error, day)).toBe(true);
  });

  it("leaves other queues as they were", () => {
    expect(shouldReportFailure("reminders", job(1), error)).toBe(true);
  });
});

describe("describeFailedJob", () => {
  it("keeps the cause through the logger and leaks no secrets", () => {
    const secret = ["ya29", "fake-access-token-for-tests-only-0123456789"].join(
      "."
    );
    const error = new Error(
      `Refresh failed for jane.doe@example.com access_token=abc123 ${secret}\n` +
        "x".repeat(900)
    );
    error.name = "GaxiosError";
    const fields = describeFailedJob("mail-sync", job(2), error);
    expect(fields).toMatchObject({
      queue: "mail-sync",
      jobName: "sync-account",
      attemptsMade: 2,
      errorName: "GaxiosError",
    });
    expect(fields.reason.length).toBeLessThanOrEqual(300);
    expect(fields.reason).not.toContain("jane.doe");
    expect(fields.reason).not.toContain("abc123");
    expect(fields.reason).not.toContain(secret);
    // The persisted row is what the logger keeps after its own filter.
    const persisted = sanitizeLogMetadata(fields);
    expect(persisted).toMatchObject({
      reason: fields.reason,
      errorName: "GaxiosError",
      attemptsMade: 2,
      jobName: "sync-account",
    });
  });
});
