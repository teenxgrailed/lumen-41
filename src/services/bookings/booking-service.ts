import { type BusySpan, ownerBusyTime } from "@/services/bookings/busy-time";
import { IdempotencyStatus, Prisma } from "@prisma/client";
import { createHash, randomBytes } from "crypto";

import { APP_NAME } from "@/lib/app-config";
import {
  addDays,
  addMinutes,
  formatInTimeZone,
  fromZonedTime,
  newDate,
} from "@/lib/date-utils";
import { EmailService } from "@/lib/email/email-service";
import { getBookingConfirmationTemplate } from "@/lib/email/templates/notifications";
import { resolveUserTimeZone } from "@/lib/flexible-hours-guard-server";
import { logger } from "@/lib/logger";
import { isValidTimeZone } from "@/lib/needt3/locale-defaults";
import { prisma } from "@/lib/prisma";

const LOG_SOURCE = "BookingService";
const SLOT_STEP_MINUTES = 15;
const SERIALIZATION_RETRIES = 3;

const isSerializationFailure = (error: unknown) =>
  error instanceof Prisma.PrismaClientKnownRequestError &&
  error.code === "P2034";

/**
 * A serializable transaction, run again when Postgres cancels it. That also
 * happens for a free slot, when something else of the owner's is written at
 * that moment. A retry reads again, so a slot really taken is still refused.
 */
async function serializable<T>(
  work: (tx: Prisma.TransactionClient) => Promise<T>
): Promise<T> {
  for (let retry = 0; ; retry += 1) {
    try {
      return await prisma.$transaction(work, {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
      });
    } catch (error) {
      if (!isSerializationFailure(error) || retry >= SERIALIZATION_RETRIES) {
        throw error;
      }
    }
  }
}

type AvailabilityWindow = { start: string; end: string };
type Availability = Record<string, AvailabilityWindow[]>;

function parseAvailability(value: unknown): Availability {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const result: Availability = {};
  for (const [day, windows] of Object.entries(value)) {
    if (!Array.isArray(windows)) continue;
    result[day] = windows.filter((window): window is AvailabilityWindow =>
      Boolean(
        window &&
          typeof window === "object" &&
          "start" in window &&
          "end" in window &&
          typeof window.start === "string" &&
          typeof window.end === "string" &&
          window.start < window.end
      )
    );
  }
  return result;
}

function overlaps(start: Date, end: Date, busyStart: Date, busyEnd: Date) {
  return start < busyEnd && end > busyStart;
}

type Buffers = { bufferBefore: number; bufferAfter: number };
type ExistingBooking = BusySpan & { bookingPage: Buffers };

/**
 * Whether the page's owner can be booked for [start, end): nothing else in the
 * slot or its buffers, and between two bookings the gap that the earlier one
 * asks for after it and the later one before it.
 */
function isFree(
  start: Date,
  end: Date,
  page: Buffers,
  busy: BusySpan[],
  bookings: ExistingBooking[]
) {
  const bufferedStart = addMinutes(start, -page.bufferBefore);
  const bufferedEnd = addMinutes(end, page.bufferAfter);
  return (
    !busy.some((span) =>
      overlaps(bufferedStart, bufferedEnd, span.start, span.end)
    ) &&
    !bookings.some((other) => {
      const after = Math.max(other.bookingPage.bufferAfter, page.bufferBefore);
      const before = Math.max(page.bufferAfter, other.bookingPage.bufferBefore);
      return overlaps(
        addMinutes(start, -after),
        addMinutes(end, before),
        other.start,
        other.end
      );
    })
  );
}

/** Busy time and bookings around [from, to], wide enough for any buffer. */
async function takenTime(
  userId: string,
  from: Date,
  to: Date,
  pageTimeZone: string,
  client: typeof prisma | Prisma.TransactionClient = prisma
) {
  const ownZone = await resolveUserTimeZone(userId);
  const lo = addDays(from, -1);
  const hi = addDays(to, 1);
  return Promise.all([
    ownerBusyTime(
      userId,
      lo,
      hi,
      isValidTimeZone(ownZone) ? ownZone : pageTimeZone,
      client
    ),
    client.booking.findMany({
      where: {
        ownerId: userId,
        status: "CONFIRMED",
        start: { lt: hi },
        end: { gt: lo },
      },
      select: {
        start: true,
        end: true,
        bookingPage: { select: { bufferBefore: true, bufferAfter: true } },
      },
    }),
  ]);
}

function zonedDateTime(dateKey: string, time: string, timeZone: string) {
  const normalized = time.length === 5 ? `${time}:00` : time.slice(0, 8);
  return fromZonedTime(`${dateKey}T${normalized}`, timeZone);
}

export async function getBookingSlots(
  slug: string,
  options: { from?: Date; days?: number } = {}
) {
  const page = await prisma.bookingPage.findFirst({
    where: {
      slug,
      isActive: true,
      user: { emailVerified: { not: null } },
    },
    select: {
      id: true,
      userId: true,
      durationMinutes: true,
      bufferBefore: true,
      bufferAfter: true,
      minimumNotice: true,
      bookingHorizonDays: true,
      timeZone: true,
      availability: true,
    },
  });
  if (!page) return null;

  // A zone saved before it was checked: offer nothing rather than fail.
  if (!isValidTimeZone(page.timeZone)) return { page, slots: [] };

  const now = new Date();
  const earliest = addMinutes(now, page.minimumNotice);
  const horizon = addDays(now, page.bookingHorizonDays);
  const requestedFrom = options.from ?? now;
  const days = Math.min(Math.max(options.days ?? 14, 1), 31);
  const requestedEnd = addDays(requestedFrom, days);
  const rangeStart = requestedFrom > now ? requestedFrom : now;
  const rangeEnd = requestedEnd < horizon ? requestedEnd : horizon;

  const [busy, bookings] = await takenTime(
    page.userId,
    rangeStart,
    rangeEnd,
    page.timeZone
  );
  const availability = parseAvailability(page.availability);
  const firstDate = newDate(
    `${formatInTimeZone(rangeStart, page.timeZone, "yyyy-MM-dd")}T12:00:00Z`
  );
  const lastDate = newDate(
    `${formatInTimeZone(rangeEnd, page.timeZone, "yyyy-MM-dd")}T12:00:00Z`
  );
  const slots: Array<{ start: string; end: string }> = [];

  for (let date = firstDate; date <= lastDate; date = addDays(date, 1)) {
    const dateKey = formatInTimeZone(date, "UTC", "yyyy-MM-dd");
    const dayOfWeek = String(
      Number(
        formatInTimeZone(
          fromZonedTime(`${dateKey}T12:00:00`, page.timeZone),
          page.timeZone,
          "i"
        )
      ) % 7
    );
    for (const window of availability[dayOfWeek] ?? []) {
      const windowStart = zonedDateTime(dateKey, window.start, page.timeZone);
      const windowEnd = zonedDateTime(dateKey, window.end, page.timeZone);
      for (
        let start = windowStart;
        addMinutes(start, page.durationMinutes) <= windowEnd;
        start = addMinutes(start, SLOT_STEP_MINUTES)
      ) {
        const end = addMinutes(start, page.durationMinutes);
        if (start < earliest || start < rangeStart || end > rangeEnd) continue;
        if (!isFree(start, end, page, busy, bookings)) continue;
        slots.push({ start: start.toISOString(), end: end.toISOString() });
      }
    }
  }

  return { page, slots };
}

export class BookingConflictError extends Error {
  constructor(public readonly code: "SLOT_UNAVAILABLE" | "INVALID_SLOT") {
    super(code);
    this.name = "BookingConflictError";
  }
}

export async function createBooking(input: {
  slug: string;
  idempotencyKey: string;
  guestName: string;
  guestEmail: string;
  start: Date;
  timeZone: string;
}) {
  const page = await prisma.bookingPage.findFirst({
    where: {
      slug: input.slug,
      isActive: true,
      user: { emailVerified: { not: null } },
    },
  });
  if (!page) return null;
  const operation = `CREATE_BOOKING:${page.id}`;
  const existing = await prisma.idempotencyRecord.findUnique({
    where: {
      userId_operation_key: {
        userId: page.userId,
        operation,
        key: input.idempotencyKey,
      },
    },
  });
  if (existing?.status === IdempotencyStatus.SUCCEEDED && existing.result) {
    return existing.result;
  }
  if (existing?.status === IdempotencyStatus.IN_PROGRESS) {
    return { commandId: existing.id, status: "IN_PROGRESS" };
  }

  const command = await prisma.idempotencyRecord.upsert({
    where: {
      userId_operation_key: {
        userId: page.userId,
        operation,
        key: input.idempotencyKey,
      },
    },
    update: {
      status: IdempotencyStatus.IN_PROGRESS,
      result: Prisma.JsonNull,
      expiresAt: addMinutes(new Date(), 10),
    },
    create: {
      userId: page.userId,
      operation,
      key: input.idempotencyKey,
      status: IdempotencyStatus.IN_PROGRESS,
      expiresAt: addMinutes(new Date(), 10),
    },
  });

  const end = addMinutes(input.start, page.durationMinutes);
  const validSlots = await getBookingSlots(page.slug, {
    from: addMinutes(input.start, -1),
    days: 1,
  });
  if (
    !validSlots?.slots.some(
      (slot) =>
        slot.start === input.start.toISOString() &&
        slot.end === end.toISOString()
    )
  ) {
    await prisma.idempotencyRecord.update({
      where: { id: command.id },
      data: { status: IdempotencyStatus.FAILED },
    });
    throw new BookingConflictError("INVALID_SLOT");
  }

  const cancelToken = randomBytes(32).toString("base64url");
  const cancelTokenHash = createHash("sha256")
    .update(cancelToken)
    .digest("hex");
  try {
    const booking = await serializable(async (tx) => {
      // Again inside the transaction: two guests may ask at once.
      const [busy, bookings] = await takenTime(
        page.userId,
        input.start,
        end,
        page.timeZone,
        tx
      );
      if (!isFree(input.start, end, page, busy, bookings)) {
        throw new BookingConflictError("SLOT_UNAVAILABLE");
      }

      const feed =
        (await tx.calendarFeed.findFirst({
          where: { userId: page.userId, type: "LOCAL" },
          orderBy: { createdAt: "asc" },
        })) ??
        (await tx.calendarFeed.create({
          data: {
            userId: page.userId,
            name: APP_NAME,
            type: "LOCAL",
            color: "#737373",
            enabled: true,
          },
        }));
      const event = await tx.calendarEvent.create({
        data: {
          feedId: feed.id,
          title: `${page.title} · ${input.guestName}`,
          description: `Booking with ${input.guestEmail}`,
          start: input.start,
          end,
          attendees: [{ name: input.guestName, email: input.guestEmail }],
          status: "confirmed",
        },
      });
      return tx.booking.create({
        data: {
          bookingPageId: page.id,
          ownerId: page.userId,
          guestName: input.guestName,
          guestEmail: input.guestEmail,
          start: input.start,
          end,
          timeZone: input.timeZone,
          calendarEventId: event.id,
          cancelTokenHash,
        },
      });
    });
    const result = {
      commandId: command.id,
      status: "SUCCEEDED",
      bookingId: booking.id,
      start: booking.start.toISOString(),
      end: booking.end.toISOString(),
      cancelToken,
    };
    await prisma.idempotencyRecord.update({
      where: { id: command.id },
      data: { status: IdempotencyStatus.SUCCEEDED, result },
    });
    void EmailService.sendEmail({
      to: input.guestEmail,
      ...getBookingConfirmationTemplate({
        title: page.title,
        startIso: booking.start.toISOString(),
        timeZone: input.timeZone,
        cancelUrl: `${process.env.NEXTAUTH_URL ?? ""}/book/cancel/${cancelToken}`,
      }),
    }).catch((error) =>
      logger.error("Booking confirmation email failed", { error }, LOG_SOURCE)
    );
    return result;
  } catch (error) {
    await prisma.idempotencyRecord.update({
      where: { id: command.id },
      data: { status: IdempotencyStatus.FAILED },
    });
    if (
      error instanceof BookingConflictError ||
      isSerializationFailure(error)
    ) {
      throw new BookingConflictError("SLOT_UNAVAILABLE");
    }
    throw error;
  }
}

export async function cancelBooking(cancelToken: string) {
  const tokenHash = createHash("sha256").update(cancelToken).digest("hex");
  const booking = await prisma.booking.findUnique({
    where: { cancelTokenHash: tokenHash },
    include: {
      bookingPage: {
        select: { cancellationHours: true },
      },
    },
  });
  if (!booking) return null;
  if (booking.status === "CANCELED") return booking;
  const cutoff = addMinutes(
    booking.start,
    -booking.bookingPage.cancellationHours * 60
  );
  if (new Date() > cutoff) {
    throw new BookingConflictError("INVALID_SLOT");
  }
  return prisma.$transaction(async (tx) => {
    const canceled = await tx.booking.update({
      where: { id: booking.id },
      data: { status: "CANCELED" },
    });
    if (booking.calendarEventId) {
      await tx.calendarEvent.updateMany({
        where: { id: booking.calendarEventId },
        data: { status: "cancelled" },
      });
    }
    return canceled;
  });
}
