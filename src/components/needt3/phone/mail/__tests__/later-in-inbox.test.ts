/**
 * "Task for later" on a message promises "in Inbox". The path from the draft
 * through the API row to both Tasks screens has to keep that promise, also for
 * the rows saved with `noSlot` before 24 Dec 2026.
 */
import { workModel } from "@/components/needt3/work/model";

import { type ApiTask, taskFromApi, taskPatchToApi } from "@/lib/needt3/map";
import type { V3MailThread } from "@/lib/needt3/map";

import { ptkModel } from "../../tasks/model";
import { mailTaskDraft } from "../model";

const TZ = "Europe/Zurich";
const TODAY = "2026-09-01";
const message = { id: "m1", subject: "Invoice 42" } as V3MailThread;

const saved = (over: Partial<ApiTask> = {}) =>
  taskFromApi(
    {
      id: "t1",
      status: "todo",
      ...taskPatchToApi(mailTaskDraft(message, "later", TODAY), TZ),
      ...over,
    } as ApiTask,
    TZ
  );

const phone = (t: ReturnType<typeof saved>, tab: "inbox" | "today") =>
  ptkModel({ tasks: [t], projects: [], today: TODAY, tab }).sections.flatMap(
    (s) => s.tasks.map((x) => x.id)
  );
const desktop = (t: ReturnType<typeof saved>, tab: "inbox" | "today") =>
  workModel({ tasks: [t], projects: [], today: TODAY, tab }).sections.flatMap(
    (s) => s.tasks.map((x) => x.id)
  );

describe.each([
  ["a new task", saved()],
  ["a task saved with noSlot before the fix", saved({ noSlot: true })],
])("mail, Task for later: %s", (_name, t) => {
  it("is in Inbox on the phone and on the desktop", () => {
    expect(phone(t, "inbox")).toEqual(["t1"]);
    expect(desktop(t, "inbox")).toEqual(["t1"]);
  });

  it("is not on Today", () => {
    expect(phone(t, "today")).toEqual([]);
    expect(desktop(t, "today")).toEqual([]);
  });
});

it("a no-slot task that did not come from mail stays out of the lists", () => {
  const t = saved({ noSlot: true, originKind: "doc" });
  expect(phone(t, "inbox")).toEqual([]);
  expect(desktop(t, "inbox")).toEqual([]);
});
