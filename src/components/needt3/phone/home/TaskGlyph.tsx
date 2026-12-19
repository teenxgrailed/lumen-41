"use client";

import {
  LuBookOpen,
  LuCamera,
  LuCode,
  LuDumbbell,
  LuGraduationCap,
  LuHeartPulse,
  LuListChecks,
  LuMail,
  LuMusic,
  LuPenLine,
  LuPencilRuler,
  LuPhone,
  LuPlane,
  LuShoppingBag,
  LuSparkles,
  LuSquareCheck,
  LuUsers,
  LuUtensils,
  LuWallet,
} from "react-icons/lu";

import { resolveTaskMark } from "@/lib/needt3/task-brand";
import {
  type TaskIconKey,
  isTaskIconKey,
  taskIconKey,
} from "@/lib/needt3/task-icon";

import { BrandMark } from "../../brand";

export const TASK_GLYPH: Record<TaskIconKey, typeof LuMail> = {
  mail: LuMail,
  call: LuPhone,
  meeting: LuUsers,
  write: LuPenLine,
  code: LuCode,
  design: LuPencilRuler,
  shop: LuShoppingBag,
  money: LuWallet,
  health: LuHeartPulse,
  workout: LuDumbbell,
  clean: LuSparkles,
  travel: LuPlane,
  read: LuBookOpen,
  study: LuGraduationCap,
  cook: LuUtensils,
  camera: LuCamera,
  music: LuMusic,
  plan: LuListChecks,
  generic: LuSquareCheck,
};

/**
 * A task's icon on a flat tile: one step of light from above and a hairline,
 * the one ink at ladder alphas. In this order: the icon the person chose
 * (`Task.icon`); the brand the title names (TikTok, Claude … in the text
 * colour); the project's own mark, where the caller passes the project; and
 * last the category the title's keyword implies (`taskIconKey`). Nothing is
 * asked of a model.
 */
export function TaskGlyph({
  title,
  icon,
  project,
  size = 18,
}: {
  title: string;
  /** The icon the person chose (`Task.icon`); without one the title decides. */
  icon?: string | null;
  /** The task's project, when the row should wear its mark as a last resort. */
  project?: { color: string | null; icon: string | null } | null;
  size?: number;
}) {
  const mark = resolveTaskMark({
    title,
    icon,
    project,
    isCategory: isTaskIconKey,
  });
  if (mark?.kind === "brand")
    return (
      <span
        className="dp-glyph"
        data-task-icon={mark.id}
        data-task-brand={mark.id}
      >
        <BrandMark id={mark.id} size={size} />
      </span>
    );
  if (mark?.kind === "project")
    return (
      <span className="dp-glyph" data-task-icon="project" data-task-project="">
        {mark.emoji ? (
          <span className="tk-mark-emoji" aria-hidden="true">
            {mark.emoji}
          </span>
        ) : (
          <span
            className="tk-mark-dot"
            aria-hidden="true"
            style={{ background: mark.color || "currentColor" }}
          />
        )}
      </span>
    );
  const key =
    mark?.kind === "category" && isTaskIconKey(mark.key)
      ? mark.key
      : isTaskIconKey(icon)
        ? icon
        : taskIconKey(title);
  const Icon = TASK_GLYPH[key];
  return (
    <span className="dp-glyph" data-task-icon={key}>
      <Icon size={size} aria-hidden="true" />
    </span>
  );
}

/** The glyph alone, no tile: a picker's choice or a button's face. */
export function TaskGlyphBare({
  iconKey,
  size = 20,
}: {
  iconKey: TaskIconKey;
  size?: number;
}) {
  const Icon = TASK_GLYPH[iconKey];
  return <Icon size={size} aria-hidden="true" />;
}
