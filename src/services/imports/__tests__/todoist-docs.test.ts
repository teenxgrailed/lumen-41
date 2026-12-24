/**
 * The data here is built from the examples in the official Todoist API docs
 * (https://developer.todoist.com/api/v1/, read 2026-12-24): the example
 * objects, the three due date formats and the error bodies. It is NOT a
 * recording of a real account. The first real import is still the first time
 * this code meets Todoist itself.
 */
import { parseTodoistRecurrence } from "@/lib/task-sync/recurrence/todoist-recurrence-converter";

import { applyImportPlan } from "../apply";
import { TodoistApiError, fetchTodoistSnapshot } from "../todoist/client";
import { planTodoistImport } from "../todoist/mapper";
import { todoistSnapshotSchema } from "../todoist/types";
import type { ImportLimitGuard } from "../types";
import { createMemoryStore } from "./memory-store";

const allowAll: ImportLimitGuard = {
  allowCreate: async () => ({ allowed: true }),
};

/* The docs' example objects. */
const project = {
  id: "6Jf8VQXxpwv56VQ7",
  name: "Shopping List",
  description: "Stuff to buy",
  color: "lime_green",
  parent_id: null,
  child_order: 1,
  order_key: "a1V",
  is_deleted: false,
  is_archived: false,
  view_style: "list",
  inbox_project: false,
  created_at: "2023-07-13T10:20:59Z",
  updated_at: "2024-12-10T13:27:29Z",
};

const section = {
  id: "3Ty8VQXxpwv28PK3",
  name: "Groceries",
  project_id: project.id,
  section_order: 1,
  order_key: "a1V",
  is_deleted: false,
  is_archived: false,
  updated_at: "2019-10-07T07:09:27.000000Z",
};

const task = {
  id: "6X7rM8997g3RQmvh",
  user_id: "2671355",
  project_id: project.id,
  content: "Buy Milk",
  description: "",
  priority: 1,
  due: null,
  deadline: null,
  parent_id: null,
  child_order: 1,
  order_key: "a1V",
  section_id: section.id,
  day_order: -1,
  labels: ["Food", "Shopping"],
  checked: false,
  is_deleted: false,
  added_at: "2025-01-21T21:28:43.841504Z",
  updated_at: "2025-01-21T21:28:43Z",
  completed_at: null,
  duration: { amount: 15, unit: "minute" },
};

const label = {
  id: "2156154810",
  name: "Food",
  color: "lime_green",
  item_order: 0,
  order_key: "a1V",
  is_deleted: false,
  is_favorite: false,
};

const taskComment = {
  id: "6X7gfQHG59V8CJJV",
  posted_uid: "2671355",
  item_id: task.id,
  content: "Note",
  file_attachment: {
    file_type: "text/plain",
    file_name: "File1.txt",
    file_size: 1234,
    file_url: "https://example.com/File1.txt",
    upload_state: "completed",
  },
  is_deleted: false,
  posted_at: "2014-10-01T14:54:55.000000Z",
  reactions: { "❤️": ["2671362"] },
};

const projectComment = {
  id: "6X7hH9GWrqWhF69Q",
  content: "Hello 2",
  project_id: project.id,
  posted_at: "2018-08-14T10:56:50.000000Z",
  file_attachment: null,
  reactions: null,
  is_deleted: false,
};

const reminder = {
  id: "6X7Vfq5rqPMM5j5q",
  item_id: task.id,
  type: "absolute",
  due: { date: "2016-08-05T07:00:00.000000Z", timezone: null },
  is_deleted: false,
};

/* The three due date formats, as the docs show them. */
const fullDayDue = {
  date: "2016-12-01",
  timezone: null,
  string: "every day",
  lang: "en",
  is_recurring: true,
};
const floatingDue = {
  date: "2016-12-01T12:00:00.000000",
  timezone: null,
  string: "every day at 12",
  lang: "en",
  is_recurring: true,
};
const fixedDue = {
  date: "2016-12-06T13:00:00.000000Z",
  timezone: "Europe/Madrid",
  string: "ev day at 2pm",
  lang: "en",
  is_recurring: true,
};

const account = {
  full_sync: true,
  sync_token: "docs-example-sync-token",
  temp_id_mapping: {},
  projects: [project],
  sections: [section],
  items: [task],
  labels: [label],
  notes: [taskComment],
  project_notes: [projectComment],
  reminders: [reminder],
};

function item(id: string, extra: Record<string, unknown> = {}) {
  return { ...task, id, content: id, labels: [], duration: null, ...extra };
}

function plan(patch: Record<string, unknown>, timeZone?: string) {
  return planTodoistImport(
    todoistSnapshotSchema.parse({ ...account, ...patch }),
    { timeZone }
  );
}

function reply(
  status: number,
  body: unknown,
  headers: Record<string, string> = {}
) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

function server(...replies: Response[]) {
  const fetchImpl = jest.fn<Promise<Response>, [string, RequestInit]>();
  for (const response of replies) fetchImpl.mockResolvedValueOnce(response);
  return fetchImpl;
}

const asFetch = (fetchImpl: unknown) => fetchImpl as typeof fetch;

const sleeper = () =>
  jest.fn<Promise<void>, [number]>().mockResolvedValue(undefined);

/* The 401 body from the docs' "expired access token" example. */
const unauthorizedBody = {
  error_tag: "UNAUTHORIZED",
  error_code: 477,
  error: "Unauthorized",
  http_code: 401,
  error_extra: { retry_after: 3, event_id: "abc" },
};

describe("Todoist import on the documented data", () => {
  it("reads every documented object", () => {
    const result = plan({});
    expect(result.projects).toHaveLength(1);
    expect(result.stages.map((s) => s.name)).toEqual(["Groceries"]);
    expect(result.tags.map((t) => t.name)).toEqual(["Food", "Shopping"]);
    expect(result.tasks[0]).toMatchObject({
      title: "Buy Milk",
      estimatedMinutes: 15,
      priorityLevel: "LOW",
      stageExternalId: section.id,
    });
    expect(result.tasks[0].description).toContain("2014-10-01: Note");
    expect(result.projects[0].description).toContain("2018-08-14: Hello 2");
    expect(result.warnings.map((w) => w.code)).toEqual(
      expect.arrayContaining(["attachment_skipped", "reminders_skipped"])
    );
  });

  it("reads full-day, floating and fixed-zone due dates and their repeats", () => {
    const result = plan(
      {
        items: [
          item("day", { due: fullDayDue }),
          item("floating", { due: floatingDue }),
          item("fixed", { due: fixedDue, deadline: { date: "2016-12-09" } }),
        ],
      },
      "Europe/Zurich"
    );
    const byId = new Map(result.tasks.map((t) => [t.externalId, t]));
    expect(byId.get("day")!.dueDate?.toISOString()).toBe(
      "2016-12-01T00:00:00.000Z"
    );
    // Floating noon is noon where the person is (Zurich, UTC+1).
    expect(byId.get("floating")!.dueDate?.toISOString()).toBe(
      "2016-12-01T11:00:00.000Z"
    );
    expect(byId.get("fixed")!.dueDate?.toISOString()).toBe(
      "2016-12-06T13:00:00.000Z"
    );
    expect(byId.get("fixed")!.deadline?.toISOString()).toBe(
      "2016-12-09T00:00:00.000Z"
    );
    expect(result.tasks.map((t) => t.recurrenceRule)).toEqual([
      "FREQ=DAILY",
      "FREQ=DAILY",
      "FREQ=DAILY",
    ]);
  });

  it("never turns a series with an end into one that repeats forever", () => {
    expect(
      parseTodoistRecurrence("every 3 days starting 1 aug ending 30 aug")
    ).toBeNull();
    expect(parseTodoistRecurrence("every day from 1 jan to 5 jan")).toBeNull();
    expect(parseTodoistRecurrence("every day starting 1 jan at 9am")).toBe(
      "FREQ=DAILY"
    );
  });

  it("maps the four priorities", () => {
    const result = plan({
      items: [4, 3, 2, 1].map((priority) => item(`p${priority}`, { priority })),
    });
    expect(result.tasks.map((t) => [t.externalId, t.priorityLevel])).toEqual(
      expect.arrayContaining([
        ["p4", "URGENT"],
        ["p3", "HIGH"],
        ["p2", "MEDIUM"],
        ["p1", "LOW"],
      ])
    );
  });

  it("keeps sub-tasks four levels deep", () => {
    const result = plan({
      items: [
        item("root"),
        item("child", { parent_id: "root", section_id: null }),
        item("grandchild", { parent_id: "child", section_id: null }),
        item("great", { parent_id: "grandchild", section_id: null }),
      ],
    });
    expect(result.parts.map((p) => p.externalId)).toEqual(["child"]);
    expect(result.tasks.map((t) => t.externalId).sort()).toEqual([
      "grandchild",
      "great",
      "root",
    ]);
    const great = result.tasks.find((t) => t.externalId === "great")!;
    expect(great.description).toContain('Sub-task of "grandchild"');
    expect(great.stageExternalId).toBe(section.id);
  });

  it("orders by order_key when the numbers are not sent", () => {
    const result = plan({
      sections: [
        { ...section, id: "s2", name: "Second", order_key: "a2" },
        { ...section, id: "s1", name: "First", order_key: "Zz" },
      ].map((s) => ({ ...s, section_order: undefined })),
    });
    expect(result.stages.map((s) => s.name)).toEqual(["First", "Second"]);
    expect(result.stages.map((s) => s.position)).toEqual([0, 1]);
  });

  it("keeps a link's words in the title and its address below", () => {
    const result = plan({
      items: [
        item("link", { content: "Read [the brief](https://example.com/b)" }),
      ],
    });
    expect(result.tasks[0].title).toBe("Read the brief");
    expect(result.tasks[0].description).toContain("https://example.com/b");
  });

  it("keeps a whole address that has brackets in it", () => {
    const result = plan({
      items: [
        item("link", {
          content:
            "Read [Mercury](https://en.wikipedia.org/wiki/Mercury_(planet)) today",
        }),
      ],
    });
    expect(result.tasks[0].title).toBe("Read Mercury today");
    expect(result.tasks[0].description).toContain(
      "https://en.wikipedia.org/wiki/Mercury_(planet)"
    );
  });

  it("keeps a sub-task's link on the task it becomes a part of", () => {
    const result = plan({
      items: [
        item("top"),
        item("sub", {
          parent_id: "top",
          content: "[Buy this](https://example.com/shoe)",
        }),
      ],
    });
    expect(result.parts[0].title).toBe("Buy this");
    expect(result.tasks[0].description).toContain(
      "Links from sub-tasks:\nBuy this: https://example.com/shoe"
    );
    expect(result.warnings.map((w) => w.code)).not.toContain(
      "subtask_details_dropped"
    );
  });

  it("leaves out completed and deleted objects and counts them", () => {
    const result = plan({
      items: [
        item("open"),
        item("done", {
          checked: true,
          completed_at: "2025-01-22T10:00:00.000000Z",
        }),
        item("gone", { is_deleted: true }),
      ],
      notes: [{ ...taskComment, is_deleted: true }],
      reminders: [],
    });
    expect(result.tasks.map((t) => t.externalId)).toEqual(["open"]);
    expect(result.skipped).toBe(2);
    expect(result.tasks[0].description).toBeNull();
  });

  it("imports an empty account as nothing", async () => {
    const snapshot = await fetchTodoistSnapshot(
      "tok",
      asFetch(
        server(
          reply(200, {
            full_sync: true,
            sync_token: "t",
            projects: [{ ...project, id: "inbox", inbox_project: true }],
            sections: [],
            items: [],
            labels: [],
            notes: [],
            project_notes: [],
            reminders: [],
          })
        )
      )
    );
    const result = await applyImportPlan(
      planTodoistImport(snapshot),
      createMemoryStore().store,
      allowAll
    );
    expect(result.counts).toEqual({
      total: 0,
      done: 0,
      skipped: 0,
      failed: 0,
    });
    expect(result.warnings).toEqual([]);
  });

  it("takes a very large account and a second run without duplicates", async () => {
    const items = Array.from({ length: 5_000 }, (_, n) =>
      item(`t${n}`, { child_order: n, order_key: null })
    );
    const large = plan({ items, notes: [], reminders: [] });
    const mem = createMemoryStore();
    await applyImportPlan(large, mem.store, allowAll);
    const again = await applyImportPlan(large, mem.store, allowAll);
    expect(mem.tasks.size).toBe(5_000);
    expect(mem.projects.size).toBe(1);
    expect(mem.stages.size).toBe(1);
    expect(again.counts.failed).toBe(0);
  });
});

describe("Todoist client against the documented errors", () => {
  it("does not retry a revoked token", async () => {
    const fetchImpl = server(
      reply(401, unauthorizedBody, { "Retry-After": "3" })
    );
    const sleep = sleeper();
    await expect(
      fetchTodoistSnapshot("tok", asFetch(fetchImpl), sleep)
    ).rejects.toMatchObject({ code: "unauthorized" });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
  });

  it("waits out a 429 for as long as Retry-After says", async () => {
    const fetchImpl = server(
      reply(429, {}, { "Retry-After": "7" }),
      reply(429, { error_extra: { retry_after: 9 } }),
      reply(200, account)
    );
    const sleep = sleeper();
    const snapshot = await fetchTodoistSnapshot(
      "tok",
      asFetch(fetchImpl),
      sleep
    );
    expect(snapshot.items).toHaveLength(1);
    expect(sleep.mock.calls).toEqual([[7_000], [9_000]]);
  });

  it("gives up on a long Retry-After and says when to come back", async () => {
    const sleep = sleeper();
    await expect(
      fetchTodoistSnapshot(
        "tok",
        asFetch(server(reply(429, {}, { "Retry-After": "840" }))),
        sleep
      )
    ).rejects.toMatchObject({
      code: "rate_limited",
      message: expect.stringContaining("Try again in 14 minutes"),
    });
    expect(sleep).not.toHaveBeenCalled();
  });

  const staleAccount = {
    ...account,
    full_sync_date_utc: "2020-01-01T00:00:00Z",
  };

  it("tops up an old full sync with an incremental one", async () => {
    const fetchImpl = server(
      reply(200, staleAccount),
      reply(200, {
        full_sync: false,
        sync_token: "next",
        items: [{ ...task, content: "Buy oat milk" }, item("new")],
      })
    );
    const snapshot = await fetchTodoistSnapshot("tok", asFetch(fetchImpl));
    expect(snapshot.items.map((i) => i.content)).toEqual([
      "Buy oat milk",
      "new",
    ]);
    const second = fetchImpl.mock.calls[1][1].body as URLSearchParams;
    expect(second.get("sync_token")).toBe(account.sync_token);
  });

  it("fails cleanly on a 5xx halfway through", async () => {
    const down = () => reply(503, { error: "Service Unavailable" });
    const fetchImpl = server(
      reply(200, staleAccount),
      down(),
      down(),
      down(),
      down()
    );
    await expect(
      fetchTodoistSnapshot("tok", asFetch(fetchImpl), sleeper())
    ).rejects.toBeInstanceOf(TodoistApiError);
    expect(fetchImpl).toHaveBeenCalledTimes(5);
  });
});
