import { entrySchema } from "@/services/tasks/subtasks";
import { placementFields } from "@/services/tasks/task-placement";
import type { TaskFieldPatch } from "@/services/tasks/task-update";
import { z } from "zod";

import { newDate } from "@/lib/date-utils";
import { TASK_BRAND_IDS } from "@/lib/needt3/task-brand";
import { TASK_ICON_KEYS } from "@/lib/needt3/task-icon";

import { TaskStatus } from "@/types/task";

/**
 * The body of a connector task update, shared by the MCP tool
 * `needt_update_task` and `PATCH /api/connect/tasks/:id`, so both accept the
 * same fields and hand the same patch to `updateTaskFields`.
 */

export const priorityOrNone = z.enum([
  "NONE",
  "LOW",
  "MEDIUM",
  "HIGH",
  "URGENT",
]);
export const energy = z.enum(["LOW", "MEDIUM", "HIGH"]);
export const repeatRule = z
  .string()
  .min(1)
  .max(500)
  .describe(
    "RRULE text, e.g. FREQ=DAILY, FREQ=WEEKLY;BYDAY=MO,WE or FREQ=MONTHLY."
  );
export const labelIds = z
  .array(z.string().min(1))
  .max(50)
  .describe("Label ids (your own tags); the task ends up with exactly these.");

/** The icon at the start of a task's row; shared by task create and update. */
export const taskIconField = z
  .string()
  .min(1)
  .max(32)
  .describe(
    `The icon at the start of the task's row: a brand (${TASK_BRAND_IDS.join(", ")}) or a category (${TASK_ICON_KEYS.join(", ")}). Left unset, Needt stores the brand the title names (TikTok in the title gives "tiktok") and a title edit keeps it in step; a rowless task shows its project's mark. Update with null clears it back to automatic.`
  );

const taskStatus = z.enum([
  TaskStatus.TODO,
  TaskStatus.IN_PROGRESS,
  TaskStatus.COMPLETED,
]);
const isoDate = z.string().min(1);

export const taskUpdateFields = {
  title: z.string().min(1).max(500).optional(),
  icon: taskIconField.nullable().optional(),
  description: z.string().max(20_000).nullable().optional(),
  dueDate: isoDate
    .nullable()
    .optional()
    .describe(
      "ISO 8601; null clears it. Moves the deadline too when the two were equal."
    ),
  deadline: isoDate
    .nullable()
    .optional()
    .describe(
      "ISO 8601 hard deadline the scheduler must beat; null clears it. Set it only to make it differ from dueDate."
    ),
  estimatedMinutes: z
    .number()
    .int()
    .min(1)
    .max(24 * 60)
    .nullable()
    .optional(),
  priority: priorityOrNone.optional(),
  recurrenceRule: repeatRule.nullable().optional(),
  labelIds: labelIds.optional(),
  scheduleId: z
    .string()
    .min(1)
    .nullable()
    .optional()
    .describe("Hours: one of your work schedule ids; null = the default."),
  energy: energy.optional(),
  status: taskStatus.optional(),
  projectId: z
    .string()
    .min(1)
    .nullable()
    .optional()
    .describe("Project in the same workspace; null removes it."),
  entry: entrySchema
    .nullable()
    .optional()
    .describe("The very first small step; null clears it."),
  entryDone: z
    .boolean()
    .optional()
    .describe(
      "Tick (true) or untick (false) the entry, the task's first step. Ticking the last subtask closes the task; the entry does not."
    ),
  fullTime: z
    .boolean()
    .nullable()
    .optional()
    .describe(
      "Do for the full time: true keeps a focus session running its whole length when the task is ticked, false ends it at once; null = auto (on for habit and repeating tasks)."
    ),
  dependsOnId: z
    .string()
    .min(1)
    .nullable()
    .optional()
    .describe(
      "Id of an open task this one waits on; null clears it. Loops are refused."
    ),
  originPageId: z
    .string()
    .min(1)
    .nullable()
    .optional()
    .describe("The page the task came from; null detaches it."),
  goalId: z
    .string()
    .min(1)
    .nullable()
    .optional()
    .describe(
      "The goal this task moves forward (from needt_list type goal); null unlinks it. The goal's progress counts it."
    ),
  milestone: z
    .boolean()
    .optional()
    .describe(
      "Mark the task as a milestone: a stage of its project's roadmap (needt_roadmap_get); false takes it off."
    ),
  roadmapOrder: z
    .number()
    .int()
    .min(0)
    .max(10_000)
    .nullable()
    .optional()
    .describe(
      "Its place among the project's milestones (0 first); null puts it after the ordered ones."
    ),
  roadmapStageId: z
    .string()
    .min(1)
    .nullable()
    .optional()
    .describe(
      "The stage (a milestone task of the same project, from needt_roadmap_get) this task is a step of; null takes it out of its stage. Moving the task to another project clears it."
    ),
  ...placementFields,
};

export const taskUpdateBody = z.object(taskUpdateFields).strict();
export type TaskUpdateBody = z.infer<typeof taskUpdateBody>;

/** The connector body as a service patch, or the date it could not read. */
export function taskFieldPatchFrom(
  args: TaskUpdateBody
): { ok: true; patch: TaskFieldPatch } | { ok: false; error: string } {
  const dueDate = args.dueDate == null ? args.dueDate : newDate(args.dueDate);
  if (dueDate && Number.isNaN(dueDate.getTime())) {
    return { ok: false, error: "dueDate must be ISO 8601" };
  }
  const deadline =
    args.deadline == null ? args.deadline : newDate(args.deadline);
  if (deadline && Number.isNaN(deadline.getTime())) {
    return { ok: false, error: "deadline must be ISO 8601" };
  }
  return {
    ok: true,
    patch: {
      title: args.title,
      icon: args.icon,
      description: args.description,
      dueDate,
      deadline,
      estimatedMinutes: args.estimatedMinutes,
      ...(args.priority === "NONE"
        ? { noPriority: true }
        : { priorityLevel: args.priority }),
      recurrenceRule: args.recurrenceRule,
      tagIds: args.labelIds,
      scheduleId: args.scheduleId,
      energyRequired: args.energy,
      status: args.status,
      projectId: args.projectId,
      entry: args.entry,
      entryDone: args.entryDone,
      fullTime: args.fullTime,
      dependsOnId: args.dependsOnId,
      originPageId: args.originPageId,
      goalId: args.goalId,
      isMilestone: args.milestone,
      roadmapOrder: args.roadmapOrder,
      roadmapStageId: args.roadmapStageId,
      start: args.start,
      pinned: args.pinned,
      autoSchedule: args.autoSchedule,
    },
  };
}
