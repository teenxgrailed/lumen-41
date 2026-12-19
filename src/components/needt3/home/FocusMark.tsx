"use client";

import { type CSSProperties, useState } from "react";

import { FiPlus } from "react-icons/fi";

import type { FocusProject } from "@/lib/needt3/day-focus";
import { projectColor } from "@/lib/needt3/project-color";

import { BrandIcon } from "../brand/BrandIcon";
import { hasBrandIcon } from "../brand/ids";
import { type Mark, type MarkKind, clusterOf } from "./week-project-model";

/**
 * A project's mark: its cover photo in a ring of its colour (colour and first
 * letter when it has no cover, or the picture does not load).
 * worked = solid ring and full cover; planned = dashed ring, lighter cover;
 * suggest = dotted grey ring, faint grey cover and the agent's own mark.
 * The accent is never a fill: the colour is a ring and a letter.
 */
export function FocusMark({
  project,
  kind,
  by,
  style,
  decorative = true,
}: {
  project: FocusProject;
  kind: MarkKind | "plain";
  /** suggest: the agent that proposed it (claude, codex, grok). */
  by?: string | null;
  style?: CSSProperties;
  decorative?: boolean;
}) {
  const [broken, setBroken] = useState<string | null>(null);
  const hue = projectColor(project.id, project.color);
  const showImg = !!project.coverUrl && broken !== project.coverUrl;
  const name = project.name.trim();
  return (
    <span
      className="wkm"
      data-kind={kind}
      style={{ ...style, ["--fm-hue" as string]: hue }}
      {...(decorative ? { "aria-hidden": true } : { role: "img" })}
    >
      {showImg ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          className="wkm-ph"
          src={project.coverUrl ?? undefined}
          alt=""
          draggable={false}
          loading="lazy"
          onError={() => setBroken(project.coverUrl)}
        />
      ) : (
        <span className="wkm-in">{(name[0] ?? "?").toUpperCase()}</span>
      )}
      {kind === "suggest" && by && hasBrandIcon(by) ? (
        <span className="wkm-ag">
          <BrandIcon id={by} size={14} />
        </span>
      ) : null}
    </span>
  );
}

/** The "+N" disc: the projects that did not fit. */
export function MoreMark({ n }: { n: number }) {
  return (
    <span className="wkm wkm-more" data-kind="more" aria-hidden="true">
      <span className="wkm-n">+{n}</span>
    </span>
  );
}

/**
 * The discs of one cell. Phone: stacked downward; desktop: overlapped
 * sideways; the month: small, sideways. At most three discs, the last turned
 * into "+N" when there are more projects than fit.
 */
export function FocusCluster({
  marks,
  small = false,
  empty = false,
}: {
  marks: readonly Mark[];
  small?: boolean;
  /** Draw the empty "+" ghost when there is nothing to show. */
  empty?: boolean;
}) {
  if (!marks.length)
    return empty ? (
      <span className="wkc wkc-n1" data-small={small || undefined}>
        <span className="wkm wkm-empty" aria-hidden="true">
          <FiPlus size={14} />
        </span>
      </span>
    ) : null;
  const { shown, more } = clusterOf(marks, small ? 2 : 3);
  const n = shown.length + (more ? 1 : 0);
  return (
    <span
      className={`wkc wkc-n${n}`}
      data-small={small || undefined}
      aria-hidden="true"
    >
      {shown.map((m, i) => (
        <FocusMark
          key={m.project.id}
          project={m.project}
          kind={m.kind}
          by={m.by}
          style={{ zIndex: n - i }}
        />
      ))}
      {more ? <MoreMark n={more} /> : null}
    </span>
  );
}
