/**
 * The data here follows the official Notion docs (developers.notion.com, read
 * 2026-12-24): the enhanced markdown reference (`markdown_version=v1`), the
 * page and property value examples and the error bodies. It is NOT a
 * recording of a real account. The first real import is still the first time
 * this code meets Notion itself.
 */
import type { JSONContent } from "@tiptap/core";

import { NotionClient } from "../notion/client";
import { isNotionHostedUrl } from "../notion/hosts";
import { pageIdFromNotionUrl } from "../notion/ids";
import { runNotionImport } from "../notion/importer";
import {
  type BuildDeps,
  type NoteCode,
  buildPageBlocks,
  splitNotionMarkdown,
} from "../notion/markdown";
import { FlattenTracker, mapPropertyValue } from "../notion/properties";
import type { NotionList, NotionSource } from "../notion/types";
import { ImportCancelledError, type ImportLimitGuard } from "../types";
import { createMemoryDb } from "./memory-store";

const allowAll: ImportLimitGuard = {
  allowCreate: async () => ({ allowed: true }),
};

/** One line per block and no blank lines, as Notion writes markdown. */
const md = (...lines: string[]) => lines.join("\n");

async function convert(markdown: string) {
  const notes: NoteCode[] = [];
  const deps: BuildDeps = {
    note: (code) => notes.push(code),
    hrefFor: () => null,
    pageFor: () => null,
    resolveFile: async ({ url, caption }) => ({ url, name: caption }),
    resolveUnknown: async () => ({ kind: "skip" }),
  };
  const blocks = await buildPageBlocks(
    splitNotionMarkdown(markdown, deps),
    deps
  );
  const nodes = blocks.map((b) => (b.content as { json: JSONContent }).json);
  const text = (n: JSONContent): string =>
    n.text ?? (n.content ?? []).map(text).join("");
  const kind = (n: JSONContent) =>
    n.type === "needtPageBlock" ? String(n.attrs?.kind) : String(n.type);
  return {
    notes,
    nodes,
    kinds: nodes.map(kind),
    texts: nodes.map(text),
    all: JSON.stringify(nodes),
  };
}

describe("Notion markdown as the docs describe it", () => {
  it("keeps every line a block of its own", async () => {
    const page = await convert(
      md("First paragraph", "Second paragraph", "---", "> one", "> two")
    );
    expect(page.kinds).toEqual([
      "paragraph",
      "paragraph",
      "horizontalRule",
      "blockquote",
      "blockquote",
    ]);
  });

  it("does not glue the next paragraph to a list", async () => {
    const page = await convert(md("- one", "- two", "After the list"));
    expect(page.kinds).toEqual(["bulletList", "paragraph"]);
    expect(page.nodes[0].content).toHaveLength(2);
  });

  it("keeps a list item's child paragraph apart from its text", async () => {
    const page = await convert(md("- item", "\tchild text", "- next"));
    const [first] = page.nodes[0].content ?? [];
    expect(first.content?.map((n) => n.type)).toEqual([
      "paragraph",
      "paragraph",
    ]);
  });

  it("reads tags nested under a list item", async () => {
    const page = await convert(
      md(
        "- item",
        '\t<callout icon="💡">',
        "\t\tNested callout",
        "\t</callout>",
        "\t![pic](https://images.example.com/a.png)"
      )
    );
    expect(page.kinds).toEqual(["bulletList", "CALLOUT", "IMAGE"]);
    expect(page.all).not.toContain("<callout");
  });

  it("reads inline math, tabs, embeds and drops meeting notes whole", async () => {
    const page = await convert(
      md(
        "Energy is $`E = mc^2`$ here",
        "<tabs>",
        "\t<tab>",
        "\t\tInside a tab",
        "\t</tab>",
        "</tabs>",
        '<embed src="https://example.com/e"></embed>',
        '<meeting-notes readOnlyViewMeetingNoteUrl="https://example.com/m">',
        "\t<summary>",
        "\t\tSecret summary",
        "\t</summary>",
        "</meeting-notes>",
        '<custom-block definition-id="11111111-1111-4111-8111-111111111111" />',
        "<empty-block/>",
        '<table_of_contents color="gray"/>'
      )
    );
    expect(page.texts[0]).toBe("Energy is E = mc^2 here");
    expect(page.kinds).toEqual(["paragraph", "paragraph", "LINK"]);
    expect(page.all).not.toMatch(/<|Secret summary/);
    expect(page.notes).toEqual(
      expect.arrayContaining(["equation", "unsupported_block"])
    );
  });

  it("leaves blank lines inside code alone", async () => {
    const page = await convert(md("```js", "a", "", "", "", "b", "```"));
    expect(page.texts[0]).toBe("a\n\n\n\nb");
  });
});

describe("Notion values and addresses from the reference", () => {
  const property = (notionType: string, type: "DATE" | "TEXT") => ({
    key: "P",
    name: "P",
    notionType,
    type,
    config: null,
    flattened: type === "TEXT",
  });
  const ctx = () => ({ titleOf: () => "Known", flatten: new FlattenTracker() });

  it("turns a date with a time_zone into the instant", () => {
    const mapped = mapPropertyValue(
      property("date", "DATE"),
      {
        type: "date",
        date: {
          start: "2026-09-15T09:00:00",
          end: null,
          time_zone: "America/Los_Angeles",
        },
      },
      ctx()
    );
    expect(mapped.value).toBe("2026-09-15T16:00:00.000Z");
  });

  it("says when a relation has more than the 25 pages sent", () => {
    const context = ctx();
    mapPropertyValue(
      property("relation", "TEXT"),
      {
        type: "relation",
        relation: [{ id: "a".repeat(32) }],
        has_more: true,
      },
      context
    );
    expect(context.flatten.describe()).toContain("first 25 links kept");
  });

  it("finds the id in an app.notion.com address", () => {
    expect(
      pageIdFromNotionUrl(
        "https://app.notion.com/p/59833787-2cf9-4fdf-8782-e53db20768a5"
      )
    ).toBe("59833787-2cf9-4fdf-8782-e53db20768a5");
  });

  it("knows Notion's files in the path-style form the reference shows", () => {
    expect(
      isNotionHostedUrl(
        "https://s3.us-west-2.amazonaws.com/secure.notion-static.com/9bc/brocolli.jpeg?X-Amz-Signature=1"
      )
    ).toBe(true);
  });
});

/* ---------- the client and the run ---------- */

const reply = (status: number, body: unknown, headers = {}) =>
  new Response(JSON.stringify(body), { status, headers });

const emptyList: NotionList = {
  results: [],
  has_more: false,
  next_cursor: null,
};

const clock = () => {
  let at = 0;
  return {
    now: () => at,
    sleep: async (ms: number) => {
      at += ms;
    },
  };
};

const client = (
  fetchImpl: jest.Mock,
  extra: Partial<ConstructorParameters<typeof NotionClient>[0]> = {}
) =>
  new NotionClient({
    tokens: { accessToken: "a", refreshToken: null },
    fetchImpl: fetchImpl as unknown as typeof fetch,
    clock: clock(),
    random: () => 0,
    ...extra,
  });

const run = (source: NotionSource, sleep = async () => undefined) =>
  runNotionImport({
    source,
    store: createMemoryDb().notionStoreFor("ws-1"),
    guard: allowAll,
    sleep,
  });

describe("Notion import against the documented answers", () => {
  it("stops on a revoked token", async () => {
    const fetchImpl = jest.fn(async () =>
      reply(401, {
        object: "error",
        status: 401,
        code: "unauthorized",
        message: "API token is invalid.",
      })
    );
    await expect(run(client(fetchImpl))).rejects.toMatchObject({
      code: "unauthorized",
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("shows it is alive while it waits out a long Retry-After", async () => {
    const onWait = jest.fn(async () => undefined);
    const fetchImpl = jest
      .fn()
      .mockResolvedValueOnce(reply(429, {}, { "retry-after": "180" }))
      .mockResolvedValueOnce(reply(200, emptyList));
    await client(fetchImpl, { onWait }).search("page");
    expect(onWait).toHaveBeenCalledTimes(36);
  });

  it("gives up a rate-limit wait as soon as the run is cancelled", async () => {
    let asked = 0;
    const isCancelled = async () => (asked += 1) > 2;
    const fetchImpl = jest
      .fn()
      .mockImplementation(async () => reply(429, {}, { "retry-after": "300" }));
    await expect(
      run(client(fetchImpl, { isCancelled }))
    ).rejects.toBeInstanceOf(ImportCancelledError);
    // Two slices of the first wait, then nothing: no further request.
    expect(asked).toBe(3);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("asks again when search is still empty, then says why", async () => {
    const search = jest.fn(async () => emptyList);
    const sleep = jest.fn(async () => undefined);
    const result = await run(
      {
        search,
        queryDataSource: async () => emptyList,
        getPageMarkdown: async () => ({ markdown: "" }),
        getBlock: async () => ({}),
      } as unknown as NotionSource,
      sleep
    );
    expect(search).toHaveBeenCalledTimes(6);
    expect(sleep).toHaveBeenCalledTimes(2);
    expect(result.counts.total).toBe(0);
    expect(result.warnings.map((w) => w.code)).toEqual(["nothing_shared"]);
  });
});
