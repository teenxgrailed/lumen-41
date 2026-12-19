import type { TaskMark as TaskMarkValue } from "@/lib/needt3/task-brand";
import type { TaskIconKey } from "@/lib/needt3/task-icon";

import { BrandMark } from "../brand";
import { TaskGlyphBare } from "../phone/home/TaskGlyph";

/**
 * The one icon at the start of a task row (`resolveTaskMark` picks it): a
 * brand's mark in the text colour, an icon the person picked, or the
 * project's own mark. A fixed square, so a list lines up whatever each row
 * carries. Decorative: the title and the project name already say it.
 */
export function TaskMark({
  mark,
  done,
  size = 16,
  reserve,
}: {
  mark: TaskMarkValue | null;
  done?: boolean;
  size?: number;
  /** Keep the empty square when there is no mark, so titles in a mixed list line up. */
  reserve?: boolean;
}) {
  if (!mark) {
    return reserve ? (
      <span
        className="tk-mark"
        aria-hidden
        data-mark="none"
        style={{ width: size, height: size }}
      />
    ) : null;
  }
  const common = {
    className: "tk-mark",
    "aria-hidden": true as const,
    "data-mark": mark.kind,
    "data-done": done ? "true" : undefined,
    style: { width: size, height: size },
  };
  if (mark.kind === "brand")
    return (
      <span {...common} data-brand={mark.id}>
        <BrandMark id={mark.id} size={size} />
      </span>
    );
  if (mark.kind === "category")
    return (
      <span {...common} data-category={mark.key}>
        <TaskGlyphBare iconKey={mark.key as TaskIconKey} size={size} />
      </span>
    );
  return mark.emoji ? (
    <span {...common}>
      <span className="tk-mark-emoji" style={{ fontSize: size - 3 }}>
        {mark.emoji}
      </span>
    </span>
  ) : (
    <span {...common}>
      <span
        className="tk-mark-dot"
        style={{ background: mark.color || "var(--text-muted)" }}
      />
    </span>
  );
}
