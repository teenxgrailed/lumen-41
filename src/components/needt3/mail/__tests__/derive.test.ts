import type { V3MailThread } from "@/lib/needt3/map";

import fixtures from "../../../../../docs/port/prototype/port/fixtures/mail-threads.json";
import {
  composeLink,
  firstName,
  groupByDay,
  headerAccounts,
  inTab,
  initials,
  madeTasks,
  messageFromSearch,
  providerLabel,
  providerLink,
  tabCounts,
} from "../derive";

const TODAY = "2026-09-01";

const rows = fixtures
  .filter((f) => !f.folder)
  .map(
    (f) =>
      ({
        id: String(f.id),
        accountId: f.accountId,
        threadId: null,
        subject: f.subject,
        from: f.from,
        fromEmail: f.fromEmail,
        receivedAt: f.receivedAt,
        preview: f.preview,
        isRead: f.isRead,
        isArchived: f.isArchived,
        trashedAt: f.trashedAt,
        needsReply: f.needsReply,
        suggestedTask: f.suggestedTask,
        to: [],
        cc: [],
        bcc: [],
        attachments: [],
      }) satisfies V3MailThread
  );

describe("madeTasks", () => {
  it("links a thread to the live task that came from it", () => {
    const made = madeTasks([
      {
        id: "t1",
        source: { kind: "mail", id: "1", quote: null },
        trashedAt: null,
      },
      {
        id: "t2",
        source: { kind: "doc", id: "1", quote: null },
        trashedAt: null,
      },
      {
        id: "t3",
        source: { kind: "mail", id: "2", quote: null },
        trashedAt: "2026-09-01T10:00:00Z",
      },
      { id: "t4", source: null, trashedAt: null },
    ]);
    expect([...made]).toEqual([["1", "t1"]]);
  });
  it("keeps the first task when a thread made two", () => {
    const made = madeTasks([
      {
        id: "a",
        source: { kind: "mail", id: "9", quote: null },
        trashedAt: null,
      },
      {
        id: "b",
        source: { kind: "mail", id: "9", quote: null },
        trashedAt: null,
      },
    ]);
    expect(made.get("9")).toBe("a");
  });
});

describe("tabs", () => {
  it("Needs you hides a thread that already became a task", () => {
    const m = { id: "1", needsReply: true };
    expect(inTab(m, "needs", new Map())).toBe(true);
    expect(inTab(m, "needs", new Map([["1", "t"]]))).toBe(false);
    expect(inTab(m, "done", new Map([["1", "t"]]))).toBe(true);
    expect(inTab({ id: "2", needsReply: false }, "all", new Map())).toBe(true);
  });
  it("counts each tab from the live list", () => {
    const made = new Map([[rows[0].id, "t"]]);
    const counts = tabCounts(rows, made);
    expect(counts.all).toBe(rows.length);
    expect(counts.done).toBe(1);
    expect(counts.needs).toBe(
      rows.filter((r) => r.needsReply && r.id !== rows[0].id).length
    );
  });
});

describe("groupByDay", () => {
  it("groups rows under Today / Yesterday / a date, in list order", () => {
    const groups = groupByDay(
      [
        { id: "a", receivedAt: "2026-09-01T09:00" },
        { id: "b", receivedAt: "2026-09-01T08:00" },
        { id: "c", receivedAt: "2026-08-31T18:00" },
        { id: "d", receivedAt: "2026-08-10T18:00" },
      ],
      TODAY
    );
    expect(groups.map((g) => [g.day, g.rows.map((r) => r.id)])).toEqual([
      ["Today", ["a", "b"]],
      ["Yesterday", ["c"]],
      [expect.stringMatching(/10/), ["d"]],
    ]);
  });
  it("puts every fixture row in exactly one group", () => {
    const groups = groupByDay(rows, TODAY);
    expect(groups.flatMap((g) => g.rows)).toHaveLength(rows.length);
    expect(new Set(groups.map((g) => g.day)).size).toBe(groups.length);
  });
});

describe("names", () => {
  it("initials and first name", () => {
    expect(initials("Jonas Weber")).toBe("JW");
    expect(initials("Print Atelier Zürich")).toBe("PA");
    expect(initials("")).toBe("?");
    expect(firstName("Jonas Weber")).toBe("Jonas");
    expect(firstName(null)).toBe("");
  });
});

describe("providerLink (Reply / Forward open the provider)", () => {
  it("opens Gmail on the account that holds the message", () => {
    expect(
      providerLink({
        provider: "GMAIL",
        externalId: "18c2f",
        address: "me@gmail.com",
      })
    ).toBe("https://mail.google.com/mail/u/me%40gmail.com/#all/18c2f");
  });
  it("opens Outlook on the web by message id", () => {
    expect(
      providerLink({
        provider: "OUTLOOK",
        externalId: "AAMk/a+b=",
        address: null,
      })
    ).toBe("https://outlook.office.com/mail/deeplink/read/AAMk%2Fa%2Bb%3D");
  });
  it("falls back to a mailto reply for IMAP", () => {
    expect(
      providerLink({
        provider: "IMAP",
        externalId: "42",
        address: "me@host.ch",
        subject: "Re: Invoice",
        fromAddress: "billing@host.ch",
      })
    ).toBe("mailto:billing%40host.ch?subject=Re%3A%20Invoice");
    expect(
      providerLink({ provider: "IMAP", externalId: "42", address: null })
    ).toBeNull();
  });
  it("has no link without a message id", () => {
    expect(providerLink(null)).toBeNull();
    expect(
      providerLink({ provider: "GMAIL", externalId: "", address: null })
    ).toBeNull();
  });
  it("names the provider", () => {
    expect(providerLabel("GMAIL")).toBe("Gmail");
    expect(providerLabel("OUTLOOK")).toBe("Outlook");
    expect(providerLabel("IMAP")).toBe("your mail app");
  });
});

describe("composeLink", () => {
  it("opens Gmail's compose view for the signed-in account", () => {
    expect(composeLink({ provider: "GMAIL", address: "me@gmail.com" })).toBe(
      "https://mail.google.com/mail/u/me%40gmail.com/?view=cm&fs=1"
    );
  });
  it("opens Outlook on the web's compose deep link", () => {
    expect(
      composeLink({ provider: "OUTLOOK", address: "me@outlook.com" })
    ).toBe("https://outlook.office.com/mail/deeplink/compose");
  });
  it("opens the default mail app for IMAP, which has no web app", () => {
    expect(composeLink({ provider: "IMAP", address: "me@host.ch" })).toBe(
      "mailto:"
    );
  });
});

describe("headerAccounts", () => {
  const gmail = { id: "a1", provider: "GMAIL", address: "me@gmail.com" };
  const outlook = { id: "a2", provider: "OUTLOOK", address: "me@outlook.com" };

  it("draws nothing until the accounts have loaded", () => {
    expect(headerAccounts(undefined)).toEqual([]);
    expect(headerAccounts(null)).toEqual([]);
  });
  it("draws Gmail and Outlook as not connected when there is no account", () => {
    expect(headerAccounts([]).map((c) => [c.label, c.missing, c.down])).toEqual(
      [
        ["Gmail", true, true],
        ["Outlook", true, true],
        ["Other mail", true, true],
      ]
    );
  });
  it("draws one chip per account, down only on ERROR", () => {
    const chips = headerAccounts([
      { ...gmail, status: "ACTIVE" },
      { ...outlook, status: "ERROR" },
    ]);
    expect(chips.map((c) => [c.label, c.down, c.missing])).toEqual([
      ["Gmail", false, false],
      ["Outlook", true, false],
    ]);
  });
  it("names two accounts of one provider by address", () => {
    const chips = headerAccounts([
      { ...gmail, status: "ACTIVE" },
      {
        id: "a3",
        provider: "GMAIL",
        address: "work@gmail.com",
        status: "ACTIVE",
      },
    ]);
    expect(chips.map((c) => c.label)).toEqual([
      "me@gmail.com",
      "work@gmail.com",
    ]);
  });
  it("names an IMAP account by address", () => {
    const chips = headerAccounts([
      { id: "a4", provider: "IMAP", address: "me@host.ch", status: "ACTIVE" },
    ]);
    expect(chips[0].label).toBe("me@host.ch");
  });
});

describe("messageFromSearch", () => {
  const list = [{ id: "m1" }, { id: "m2" }];
  it("returns the id of a message that is in the list", () => {
    expect(messageFromSearch("?message=m2", list)).toBe("m2");
    expect(messageFromSearch("?x=1&message=m1", list)).toBe("m1");
  });
  it("is null with no param or a message that is not there", () => {
    expect(messageFromSearch("", list)).toBeNull();
    expect(messageFromSearch("?message=zz", list)).toBeNull();
    expect(messageFromSearch("?message=m1", [])).toBeNull();
  });
});
