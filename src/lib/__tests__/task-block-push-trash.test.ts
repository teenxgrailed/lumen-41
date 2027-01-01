import {
  createGoogleEvent,
  deleteGoogleEvent,
  updateGoogleEvent,
} from "@/lib/google-calendar";
import { prisma } from "@/lib/prisma";

import { pushTaskBlock } from "../task-block-push";

jest.mock("@/lib/google-calendar", () => ({
  createGoogleEvent: jest.fn(),
  updateGoogleEvent: jest.fn(),
  deleteGoogleEvent: jest.fn(),
}));
jest.mock("@/lib/prisma", () => ({
  prisma: {
    task: { findUnique: jest.fn(), update: jest.fn() },
    autoScheduleSettings: { findUnique: jest.fn() },
    userSettings: { findUnique: jest.fn() },
    calendarFeed: { findUnique: jest.fn() },
  },
}));

const db = prisma as unknown as Record<string, Record<string, jest.Mock>>;
const task = {
  id: "t1",
  title: "Call the dentist",
  source: null,
  status: "todo",
  scheduledStart: new Date("2027-01-04T13:00:00.000Z"),
  scheduledEnd: new Date("2027-01-04T13:30:00.000Z"),
  blockEventId: "event",
  blockFeedId: "feed",
  trashedAt: null as Date | null,
};

beforeEach(() => {
  jest.clearAllMocks();
  db.autoScheduleSettings.findUnique.mockResolvedValue({
    pushTasksToCalendar: true,
    pushTasksFeedId: "feed",
  });
  db.userSettings.findUnique.mockResolvedValue({ timeZone: "Europe/Zurich" });
  db.calendarFeed.findUnique.mockResolvedValue({
    id: "feed",
    type: "GOOGLE",
    accountId: "account",
    url: "calendar",
    account: {},
  });
});

it("takes the event out of the person's calendar with a task in Trash", async () => {
  db.task.findUnique.mockResolvedValue({ ...task, trashedAt: new Date() });
  await pushTaskBlock("u1", "t1");
  expect(deleteGoogleEvent).toHaveBeenCalledTimes(1);
  expect(updateGoogleEvent).not.toHaveBeenCalled();
});

it("keeps it for a task that is not", async () => {
  db.task.findUnique.mockResolvedValue(task);
  await pushTaskBlock("u1", "t1");
  expect(deleteGoogleEvent).not.toHaveBeenCalled();
  expect(updateGoogleEvent).toHaveBeenCalledTimes(1);
});

it("puts it back when the task is restored, once", async () => {
  // The row as the database would hold it, through Trash and back.
  let row = { ...task };
  db.task.findUnique.mockImplementation(async () => row);
  db.task.update.mockImplementation(async ({ data }) => {
    row = { ...row, ...data };
    return row;
  });
  jest.mocked(createGoogleEvent).mockResolvedValue({ id: "again" } as never);

  row.trashedAt = new Date();
  await pushTaskBlock("u1", "t1");
  expect(row.blockEventId).toBeNull();
  await pushTaskBlock("u1", "t1");
  expect(deleteGoogleEvent).toHaveBeenCalledTimes(1);
  expect(createGoogleEvent).not.toHaveBeenCalled();

  row.trashedAt = null;
  await pushTaskBlock("u1", "t1");
  expect(createGoogleEvent).toHaveBeenCalledTimes(1);
  expect(jest.mocked(createGoogleEvent).mock.calls[0][3]).toMatchObject({
    title: task.title,
    start: task.scheduledStart,
    end: task.scheduledEnd,
  });
  expect(row.blockEventId).toBe("again");
});
