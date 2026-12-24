import type { PageBlockInput } from "@/services/pages/page-write-path";
import type { JSONContent } from "@tiptap/core";
import { MarkdownManager } from "@tiptap/markdown";

import { pageBlocksFromDocument } from "@/components/pages/page-document";

import {
  pageEditorExtensions,
  pageEditorSchema,
} from "@/lib/pages/page-editor-schema";
import { safeUrl } from "@/lib/pages/safe-url";

/**
 * Notion's page markdown ("enhanced markdown", `markdown_version=v1`, see
 * https://developers.notion.com/guides/data-apis/enhanced-markdown, read
 * 2026-12-24) to Needt page blocks.
 *
 * One line is one block (empty lines are stripped by Notion), so a blank line
 * is put back between blocks before CommonMark sees them.
 *
 * Enhanced markdown is CommonMark plus Notion tags (callouts, toggles,
 * columns, tables, page references, mentions, media, unknown blocks). The
 * tags are resolved first, in two steps: `splitNotionMarkdown` (pure) turns
 * the text into plain-markdown segments and "atoms" (blocks that need a
 * lookup or a download); `buildPageBlocks` resolves the atoms, parses each
 * markdown segment with @tiptap/markdown against the page editor's own
 * extensions, and hands the document to `pageBlocksFromDocument`, the same
 * function the editor saves through.
 *
 * Server and worker only: @tiptap/markdown must not reach a client bundle.
 */

const MAX_DEPTH = 12;

export type NoteCode =
  | "equation"
  | "synced_block"
  | "unsupported_block"
  | "link_unresolved"
  | "link_unsafe";

export type MediaKind = "image" | "file" | "audio" | "video" | "pdf";

export type AtomSpec =
  | { type: "callout"; text: string; icon: string | null }
  | { type: "toggle"; text: string }
  | { type: "media"; media: MediaKind; url: string; caption: string }
  | { type: "page"; url: string; title: string; database: boolean }
  | { type: "embed"; url: string }
  | { type: "unknown"; url: string; alt: string };

export type Segment =
  | { type: "markdown"; text: string }
  | { type: "atom"; atom: AtomSpec };

export interface SplitContext {
  /** Local `/pages/<id>` href for a Notion URL, or null when not imported. */
  hrefFor(notionUrl: string): string | null;
  note(code: NoteCode, detail?: string): void;
}

/* ---------- small helpers ---------- */

function parseAttrs(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const match of text.matchAll(/([\w-]+)="([^"]*)"/g)) {
    out[match[1]] = match[2].replace(/&quot;/g, '"').replace(/&amp;/g, "&");
  }
  return out;
}

const TRAILING_ATTR_LIST = /\s*\{(?:[A-Za-z_-]+="[^"]*"\s*)+\}\s*$/;
const LIST_ITEM = /^(?:[-*+]|\d+[.)])\s/;
const FENCE = /^\s*(`{3,}|~{3,})/;

function dedent(lines: string[]): string[] {
  return lines.map((line) =>
    line.startsWith("\t")
      ? line.slice(1)
      : line.startsWith("    ")
        ? line.slice(4)
        : line
  );
}

/** Text of one markdown line without markers or inline formatting. */
function plainText(line: string): string {
  return line
    .replace(/^\s*(?:#{1,6}\s+|[-*+]\s+(?:\[[ xX]\]\s+)?|\d+[.)]\s+|>\s*)/, "")
    .replace(TRAILING_ATTR_LIST, "")
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<[^>]+>/g, "")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[*~`]/g, "")
    .replace(/\\([\\`*_{}[\]()#+\-.!|<>~$^])/g, "$1")
    .trim();
}

function escapeLinkText(text: string) {
  return text.replace(/([[\]])/g, "\\$1");
}

function dateText(attrs: Record<string, string>): string {
  const start = [attrs.start, attrs.startTime].filter(Boolean).join(" ");
  const end = [attrs.end, attrs.endTime].filter(Boolean).join(" ");
  return end ? `${start} → ${end}` : start;
}

/* ---------- inline tags ---------- */

const MENTION =
  /<(mention-(?:user|page|database|data-source|agent))\b([^>]*?)(?:\/>|>([\s\S]*?)<\/\1>)/g;
const MENTION_DATE = /<mention-date\b([^>]*?)\/?>/g;
const SPAN = /<span\b[^>]*>([\s\S]*?)<\/span>/g;
const BREAK = /<br\s*\/?>/gi;
const INLINE_MATH = /(?<![\\$])\$([^$\n]+?)(?<!\\)\$(?!\$)/g;
/** How Notion writes inline math: $`E = mc^2`$. */
const TICKED_MATH = /\$`([^`\n]+)`\$/g;

/** Resolves the inline Notion tags of a markdown line (outside code spans). */
function inlineConvert(
  line: string,
  ctx: SplitContext,
  options: { inTable?: boolean } = {}
): string {
  return line
    .replace(TICKED_MATH, (_all, expression: string) => {
      ctx.note("equation");
      return `\`${expression.trim()}\``;
    })
    .split(/(`[^`\n]*`)/)
    .map((part, index) => {
      if (index % 2 === 1) return part;
      return part
        .replace(MENTION, (_all, tag: string, attrText: string, body) => {
          const attrs = parseAttrs(attrText);
          const label = String(body ?? "").trim();
          if (tag === "mention-user" || tag === "mention-agent") {
            return `@${label || "someone"}`;
          }
          const title = label || "Untitled";
          const href = attrs.url ? ctx.hrefFor(attrs.url) : null;
          if (href) return `[${escapeLinkText(title)}](${href})`;
          if (attrs.url && /^https?:\/\//.test(attrs.url)) {
            ctx.note("link_unresolved", title);
            return `[${escapeLinkText(title)}](${attrs.url})`;
          }
          return title;
        })
        .replace(MENTION_DATE, (_all, attrText: string) =>
          dateText(parseAttrs(attrText))
        )
        .replace(SPAN, "$1")
        .replace(BREAK, options.inTable ? " " : "  \n")
        .replace(INLINE_MATH, (_all, expression: string) => {
          ctx.note("equation");
          return `\`${expression.trim()}\``;
        });
    })
    .join("");
}

/* ---------- tables ---------- */

function tableToMarkdown(bodyLines: string[], ctx: SplitContext): string {
  const body = bodyLines.join("\n");
  const rows: string[][] = [];
  for (const row of body.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/g)) {
    const cells: string[] = [];
    for (const cell of row[1].matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/g)) {
      cells.push(
        inlineConvert(cell[1].replace(/\s*\n\s*/g, " ").trim(), ctx, {
          inTable: true,
        }).replace(/\|/g, "\\|")
      );
    }
    rows.push(cells);
  }
  const width = Math.max(0, ...rows.map((r) => r.length));
  if (rows.length === 0 || width === 0) return "";
  const line = (cells: string[]) =>
    `| ${Array.from({ length: width }, (_v, i) => cells[i] ?? "").join(" | ")} |`;
  return [
    line(rows[0]),
    line(Array.from({ length: width }, () => "---")),
    ...rows.slice(1).map(line),
  ].join("\n");
}

/* ---------- block splitter ---------- */

const CONTAINER_OPEN =
  /^<(callout|details|columns|column|tabs|tab|table|synced_block|synced_block_reference|meeting-notes)\b([^>]*?)(?<!\/)>(.*)$/;
const PAGE_TAG =
  /^<(page|database)\b([^>]*)>([\s\S]*?)<\/\1>\s*(?:\{[^}]*\})?\s*$/;
const MEDIA_TAG = /^<(audio|video|file|pdf)\b([^>]*)>([\s\S]*?)<\/\1>\s*$/;
const UNKNOWN_TAG = /^<unknown\b([^>]*?)\/?>\s*$/;
const DROPPED_TAG = /^<(?:table_of_contents|empty-block)\b[^>]*\/?>\s*$/;
const UNSUPPORTED_TAG = /^<(custom-block|meeting-notes)\b/;
const EMBED_TAG = /^<embed\b([^>]*?)\/?>(?:[\s\S]*?<\/embed>)?\s*$/;
const TABLE_ROW = /^\s*\|/;
const INDENTED_LIST_ITEM = /^\s*(?:[-*+]|\d+[.)])\s/;

/**
 * Blocks back into markdown: list items and table rows stay together, every
 * other pair gets the blank line that keeps CommonMark from merging them.
 */
function joinBlocks(blocks: string[]): string {
  let out = "";
  let previous = "";
  for (const block of blocks) {
    if (!block.trim()) continue;
    const tight =
      (INDENTED_LIST_ITEM.test(previous) && INDENTED_LIST_ITEM.test(block)) ||
      (TABLE_ROW.test(previous) && TABLE_ROW.test(block));
    out += out ? `${tight ? "\n" : "\n\n"}${block}` : block;
    previous = block;
  }
  return out;
}
const IMAGE_LINE =
  /^!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)\s*(?:\{[^}]*\})?\s*$/;

function convertLines(
  lines: string[],
  ctx: SplitContext,
  depth: number
): Segment[] {
  const segments: Segment[] = [];
  let buffer: string[] = [];

  const flush = () => {
    const text = joinBlocks(buffer).replace(/\s+$/, "");
    if (text.trim()) segments.push({ type: "markdown", text });
    buffer = [];
  };
  const atom = (spec: AtomSpec) => {
    flush();
    segments.push({ type: "atom", atom: spec });
  };
  const nested = (body: string[]) => {
    flush();
    segments.push(...convertLines(dedent(body), ctx, depth + 1));
  };

  if (depth > MAX_DEPTH) {
    return [{ type: "markdown", text: lines.join("\n") }];
  }

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];

    // Fenced code is literal, and one block.
    const fence = FENCE.exec(line);
    if (fence) {
      const code = [line];
      i += 1;
      while (i < lines.length) {
        code.push(lines[i]);
        const closing = FENCE.exec(lines[i])?.[1];
        i += 1;
        if (closing?.[0] === fence[1][0] && closing.length >= fence[1].length)
          break;
      }
      buffer.push(code.join("\n"));
      continue;
    }

    // Block equation: $$ ... $$ becomes a code block.
    if (line.trim() === "$$") {
      const body: string[] = [];
      i += 1;
      while (i < lines.length && lines[i].trim() !== "$$") {
        body.push(lines[i]);
        i += 1;
      }
      i += 1;
      ctx.note("equation");
      buffer.push(["```latex", ...body, "```"].join("\n"));
      continue;
    }

    // Tags may sit indented under a list item; they become its siblings.
    const indent = "\t".repeat(line.length - line.replace(/^\t+/, "").length);
    const outdent = (l: string) =>
      l.startsWith(indent) ? l.slice(indent.length) : l;
    const container = CONTAINER_OPEN.exec(outdent(line));
    if (container) {
      const [, name, attrText, tail] = container;
      const closer = `</${name}>`;
      let body: string[];
      const sameLine = tail.endsWith(closer);
      if (sameLine) {
        body =
          tail.length > closer.length ? [tail.slice(0, -closer.length)] : [];
        i += 1;
      } else {
        body = tail.trim() ? [tail] : [];
        i += 1;
        let closed = false;
        while (i < lines.length) {
          if (outdent(lines[i]).trimEnd() === closer) {
            closed = true;
            i += 1;
            break;
          }
          body.push(outdent(lines[i]));
          i += 1;
        }
        if (!closed) ctx.note("unsupported_block", `unclosed <${name}>`);
      }
      const attrs = parseAttrs(attrText);

      if (name === "meeting-notes") {
        ctx.note("unsupported_block", name);
      } else if (name === "table") {
        flush();
        const markdown = tableToMarkdown(body, ctx);
        if (markdown) segments.push({ type: "markdown", text: markdown });
      } else if (name === "callout") {
        const inner = dedent(body);
        const first = inner.findIndex((l) => l.trim() !== "");
        const text =
          first === -1 ? "" : plainText(inlineConvert(inner[first], ctx));
        atom({ type: "callout", text, icon: attrs.icon ?? null });
        if (first !== -1 && first + 1 < inner.length) {
          segments.push(
            ...convertLines(inner.slice(first + 1), ctx, depth + 1)
          );
        }
      } else if (name === "details") {
        const inner = dedent(body);
        const first = inner.findIndex((l) => l.trim() !== "");
        let title = "";
        let rest = inner;
        if (first !== -1) {
          const summary = /^<summary>([\s\S]*?)<\/summary>\s*$/.exec(
            inner[first].trim()
          );
          if (summary) {
            title = plainText(inlineConvert(summary[1], ctx));
            rest = inner.slice(first + 1);
          }
        }
        atom({ type: "toggle", text: title });
        segments.push(...convertLines(rest, ctx, depth + 1));
      } else {
        if (name.startsWith("synced_block")) ctx.note("synced_block");
        // columns, tabs, synced blocks: the children in reading order.
        nested(body);
      }
      continue;
    }

    const trimmed = line.trim();
    const pageTag = PAGE_TAG.exec(trimmed);
    if (pageTag) {
      const attrs = parseAttrs(pageTag[2]);
      atom({
        type: "page",
        url: attrs.url ?? "",
        title: plainText(pageTag[3]) || "Untitled",
        database: pageTag[1] === "database",
      });
      i += 1;
      continue;
    }
    const mediaTag = MEDIA_TAG.exec(trimmed);
    if (mediaTag) {
      const attrs = parseAttrs(mediaTag[2]);
      atom({
        type: "media",
        media: mediaTag[1] as MediaKind,
        url: attrs.src ?? "",
        caption: plainText(mediaTag[3]),
      });
      i += 1;
      continue;
    }
    const unknownTag = UNKNOWN_TAG.exec(trimmed);
    if (unknownTag) {
      const attrs = parseAttrs(unknownTag[1]);
      atom({ type: "unknown", url: attrs.url ?? "", alt: attrs.alt ?? "" });
      i += 1;
      continue;
    }
    const embed = EMBED_TAG.exec(trimmed);
    if (embed) {
      atom({ type: "embed", url: parseAttrs(embed[1]).src ?? "" });
      i += 1;
      continue;
    }
    if (DROPPED_TAG.test(trimmed)) {
      i += 1;
      continue;
    }
    const unsupported = UNSUPPORTED_TAG.exec(trimmed);
    if (unsupported) {
      ctx.note("unsupported_block", unsupported[1]);
      i += 1;
      continue;
    }
    const image = IMAGE_LINE.exec(trimmed);
    if (image) {
      atom({ type: "media", media: "image", url: image[2], caption: image[1] });
      i += 1;
      continue;
    }

    const cleaned = inlineConvert(line.replace(TRAILING_ATTR_LIST, ""), ctx);
    buffer.push(cleaned);
    i += 1;

    // A paragraph, heading or quote with tab-indented lines under it has
    // children; markdown would read them as code, so they become siblings.
    if (trimmed && !line.startsWith("\t") && !LIST_ITEM.test(line)) {
      const children: string[] = [];
      let j = i;
      while (j < lines.length) {
        if (lines[j].startsWith("\t")) {
          children.push(lines[j]);
          j += 1;
        } else if (
          lines[j].trim() === "" &&
          lines
            .slice(j)
            .find((l) => l.trim() !== "")
            ?.startsWith("\t")
        ) {
          children.push("");
          j += 1;
        } else break;
      }
      if (children.length > 0) {
        nested(children);
        i = j;
      }
    }
  }

  flush();
  return segments;
}

export function splitNotionMarkdown(
  markdown: string,
  ctx: SplitContext
): Segment[] {
  return convertLines(markdown.replace(/\r\n?/g, "\n").split("\n"), ctx, 0);
}

/* ---------- document ---------- */

export type FileRef = {
  url: string;
  name: string;
  assetId?: string;
  mimeType?: string;
};

export type UnknownRef =
  | { kind: "bookmark" | "link"; url: string; title: string }
  /** An address that failed the URL allowlist: shown as plain text. */
  | { kind: "text"; text: string }
  | { kind: "skip" };

export interface BuildDeps extends SplitContext {
  /** The local page a Notion URL names, for a page reference block. */
  pageFor(notionUrl: string): { localId: string; title: string } | null;
  resolveFile(spec: {
    media: MediaKind;
    url: string;
    caption: string;
  }): Promise<FileRef>;
  resolveUnknown(spec: { url: string; alt: string }): Promise<UnknownRef>;
}

let manager: MarkdownManager | null = null;

export function parseMarkdown(text: string): JSONContent[] {
  manager ??= new MarkdownManager({
    extensions: pageEditorExtensions as never,
  });
  return manager.parse(text).content ?? [];
}

function special(kind: string, data: Record<string, unknown>): JSONContent {
  return {
    type: "needtPageBlock",
    attrs: { kind, data: JSON.stringify(data) },
  };
}

function paragraph(text: string): JSONContent {
  return {
    type: "paragraph",
    ...(text ? { content: [{ type: "text", text }] } : {}),
  };
}

/** A node the editor schema accepts, else a plain paragraph of its text. */
function validated(node: JSONContent): JSONContent {
  try {
    pageEditorSchema.nodeFromJSON(node).check();
    return node;
  } catch {
    const text = (function collect(n: JSONContent): string {
      return n.text ?? (n.content ?? []).map(collect).join(" ");
    })(node);
    return paragraph(text.trim());
  }
}

/**
 * Imported addresses are untrusted: a link, bookmark, file, image or page
 * mention whose address fails the shared allowlist (`@/lib/pages/safe-url`)
 * becomes plain text and a `link_unsafe` note, never a clickable block.
 */
function unsafeAsText(deps: BuildDeps, ...labels: string[]): JSONContent[] {
  deps.note("link_unsafe");
  return [paragraph(labels.find((label) => label.trim()) ?? "")];
}

/**
 * Walks parsed markdown and drops what the allowlist refuses: a link mark
 * with an unsafe href is removed (its text stays), an image with an unsafe
 * src turns into its alt text.
 */
function sanitizeNode(
  node: JSONContent,
  parent: string | undefined,
  onUnsafe: () => void
): JSONContent | null {
  if (node.type === "image") {
    if (safeUrl(node.attrs?.src, { allowMailto: false })) return node;
    onUnsafe();
    const alt = String(node.attrs?.alt ?? node.attrs?.src ?? "").trim();
    if (parent === "paragraph" || parent === "heading") {
      return alt ? { type: "text", text: alt } : null;
    }
    return paragraph(alt);
  }
  const out: JSONContent = { ...node };
  if (node.marks) {
    const marks = node.marks.filter((mark) => {
      if (mark.type !== "link") return true;
      if (safeUrl(mark.attrs?.href)) return true;
      onUnsafe();
      return false;
    });
    if (marks.length > 0) out.marks = marks;
    else delete out.marks;
  }
  if (node.content) {
    out.content = node.content
      .map((child) => sanitizeNode(child, node.type, onUnsafe))
      .filter((child): child is JSONContent => child !== null);
  }
  return out;
}

async function atomNodes(
  atom: AtomSpec,
  deps: BuildDeps
): Promise<JSONContent[]> {
  switch (atom.type) {
    case "callout":
      return [special("CALLOUT", { text: atom.text, icon: atom.icon })];
    case "toggle":
      return [special("TOGGLE", { text: atom.text })];
    case "embed": {
      if (!atom.url) return [];
      const href = safeUrl(atom.url);
      if (!href) return unsafeAsText(deps, atom.url);
      return [special("LINK", { url: href, title: href })];
    }
    case "page": {
      const target = deps.pageFor(atom.url);
      if (target) {
        const href = safeUrl(`/pages/${target.localId}`);
        if (!href) return unsafeAsText(deps, atom.title, target.title);
        return [
          special("PAGE_MENTION", {
            pageId: target.localId,
            title: atom.title || target.title,
            url: href,
          }),
        ];
      }
      deps.note("link_unresolved", atom.title);
      if (!atom.url) return [paragraph(atom.title)];
      const link = safeUrl(atom.url);
      if (!link) return unsafeAsText(deps, atom.title, atom.url);
      return [special("LINK", { url: link, title: atom.title })];
    }
    case "media": {
      if (atom.url && !safeUrl(atom.url, { allowMailto: false })) {
        return unsafeAsText(deps, atom.caption, atom.url);
      }
      const file = await deps.resolveFile({
        media: atom.media,
        url: atom.url,
        caption: atom.caption,
      });
      const fileUrl = file.url ? safeUrl(file.url, { allowMailto: false }) : "";
      if (fileUrl === null) {
        return unsafeAsText(deps, atom.caption, file.name);
      }
      const data = {
        url: fileUrl,
        name: atom.caption || file.name,
        ...(file.assetId ? { assetId: file.assetId } : {}),
        ...(file.mimeType ? { mimeType: file.mimeType } : {}),
      };
      return [special(atom.media === "image" ? "IMAGE" : "FILE", data)];
    }
    case "unknown": {
      const resolved = await deps.resolveUnknown({
        url: atom.url,
        alt: atom.alt,
      });
      if (resolved.kind === "skip") return [];
      if (resolved.kind === "text") return unsafeAsText(deps, resolved.text);
      const href = safeUrl(resolved.url);
      if (!href) return unsafeAsText(deps, resolved.title, resolved.url);
      return [
        special(resolved.kind === "bookmark" ? "BOOKMARK" : "LINK", {
          url: href,
          title: resolved.title,
        }),
      ];
    }
  }
}

export async function buildPageBlocks(
  segments: Segment[],
  deps: BuildDeps
): Promise<PageBlockInput[]> {
  const nodes: JSONContent[] = [];
  for (const segment of segments) {
    if (segment.type === "markdown") {
      for (const parsed of parseMarkdown(segment.text)) {
        const clean = sanitizeNode(parsed, undefined, () =>
          deps.note("link_unsafe")
        );
        if (clean) nodes.push(validated(clean));
      }
    } else {
      nodes.push(...(await atomNodes(segment.atom, deps)));
    }
  }
  if (nodes.length === 0) return [];
  return pageBlocksFromDocument({
    type: "doc",
    content: nodes,
  }) as PageBlockInput[];
}
