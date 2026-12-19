import { AutoScheduleSettings, Task } from "@prisma/client";

import { getEnergyLevelForTime } from "@/lib/autoSchedule";
import {
  differenceInHours,
  differenceInMinutes,
  formatInTimeZone,
  newDate,
  toZonedTime,
} from "@/lib/date-utils";
import { type Chronotype, chronotypeEnergy } from "@/lib/needt3/chronotype";
import { DEFAULT_HIGH_ENERGY, inHighEnergy } from "@/lib/needt3/energy";

import { EnergyLevel, SlotScore, TimeSlot } from "@/types/scheduling";
import { Priority } from "@/types/task";

import {
  DAY_FOCUS_WEIGHT,
  type DayFocusMap,
  dayFocusFactor,
} from "./day-focus-lean";

interface ProjectTask {
  start: Date;
  end: Date;
}

export class SlotScorer {
  constructor(
    private settings: AutoScheduleSettings,
    private scheduledTasks: Map<string, ProjectTask[]> = new Map(),
    /**
     * The person's time zone: energy windows and morning/afternoon/evening
     * are their hours, not the server's. Without one, the process's own.
     */
    private timeZone?: string,
    /**
     * The person's chronotype curve, when they picked one and the
     * `energy_curve` flag and their plan allow it (`SchedulingService`).
     */
    private chronotype: Chronotype | null = null,
    /**
     * Planned focus projects per local date (day focus). Empty = the factor
     * is left out of the score entirely, so totals are exactly as before.
     */
    private dayFocus: DayFocusMap = new Map()
  ) {}

  /** The slot's hour on the person's clock. */
  private localHour(date: Date): number {
    return this.timeZone
      ? toZonedTime(date, this.timeZone).getHours()
      : date.getHours();
  }

  // Add method to update scheduled tasks
  updateScheduledTasks(tasks: Task[]) {
    this.scheduledTasks.clear();
    tasks.forEach((task) => {
      if (task.scheduledStart && task.scheduledEnd) {
        // Tasks without a project share the "none" bucket that
        // addScheduledTaskConflict uses, so hasInMemoryConflict sees them
        const key = task.projectId || "none";
        const projectTasks = this.scheduledTasks.get(key) || [];
        projectTasks.push({
          start: task.scheduledStart,
          end: task.scheduledEnd,
        });
        this.scheduledTasks.set(key, projectTasks);
      }
    });
  }

  scoreSlot(slot: TimeSlot, task: Task): SlotScore {
    const factors: SlotScore["factors"] = {
      workHourAlignment: this.scoreWorkHourAlignment(slot),
      energyLevelMatch: this.scoreEnergyLevelMatch(slot, task),
      projectProximity: this.scoreProjectProximity(slot, task),
      bufferAdequacy: this.scoreBufferAdequacy(slot),
      timePreference: this.scoreTimePreference(slot, task),
      deadlineProximity: this.scoreDeadlineProximity(slot, task),
      priorityScore: this.scorePriority(task),
    };
    if (this.dayFocus.size > 0) {
      factors.dayFocus = this.scoreDayFocus(slot, task);
    }

    // Calculate total score (weighted average)
    const weights: Record<keyof SlotScore["factors"], number> = {
      workHourAlignment: 1.0,
      energyLevelMatch: 1.5,
      projectProximity: 0.5,
      bufferAdequacy: 0.8,
      timePreference: 1.2,
      deadlineProximity: 3.0,
      priorityScore: 1.8,
      dayFocus: DAY_FOCUS_WEIGHT,
    };

    // Only the factors present count, so a run without day focus is unchanged.
    const totalWeight = Object.keys(factors).reduce(
      (sum, key) => sum + weights[key as keyof typeof weights],
      0
    );
    const weightedSum = Object.entries(factors).reduce((sum, [key, value]) => {
      const weight = weights[key as keyof typeof weights];
      const contribution = value * weight;
      return sum + contribution;
    }, 0);

    const total = weightedSum / totalWeight;

    return {
      total,
      factors,
    };
  }

  /**
   * Soft preference for the day's planned focus projects. Neutral without
   * focus, without a project, or when a deadline is near (it wins).
   */
  private scoreDayFocus(slot: TimeSlot, task: Task): number {
    const zone = this.timeZone;
    const dayKey = formatInTimeZone(slot.start, zone ?? "UTC", "yyyy-MM-dd");
    const due = task.deadline ?? task.dueDate;
    return dayFocusFactor({
      map: this.dayFocus,
      dayKey,
      projectId: task.projectId,
      task: {
        deadlineKey: due
          ? formatInTimeZone(due, zone ?? "UTC", "yyyy-MM-dd")
          : null,
        hardDeadline: task.hardDeadline,
      },
    });
  }

  private scoreWorkHourAlignment(slot: TimeSlot): number {
    return slot.isWithinWorkHours ? 1 : 0;
  }

  /**
   * A task's weight: its own `energyLevel`, else `energyRequired` when that
   * says something (HIGH or LOW; MEDIUM is the column's default, so it is not
   * a preference). Null = no preference.
   */
  private taskEnergy(task: Task): EnergyLevel | null {
    if (task.energyLevel) return task.energyLevel as EnergyLevel;
    const required = task.energyRequired;
    return required && required !== "MEDIUM"
      ? (required.toLowerCase() as EnergyLevel)
      : null;
  }

  /**
   * The energy of the hour: the person's windows (Your day); when they have
   * set no high-energy hours at all, their chronotype curve if they picked
   * one, else the morning (`DEFAULT_HIGH_ENERGY`).
   */
  private slotEnergy(hour: number): EnergyLevel | null {
    const set = getEnergyLevelForTime(hour, this.settings);
    if (set) return set;
    const noHighSaved =
      this.settings.highEnergyStart == null ||
      this.settings.highEnergyEnd == null;
    if (noHighSaved && this.chronotype) {
      return chronotypeEnergy(hour, this.chronotype);
    }
    return noHighSaved && inHighEnergy(hour, DEFAULT_HIGH_ENERGY)
      ? "high"
      : null;
  }

  private scoreEnergyLevelMatch(slot: TimeSlot, task: Task): number {
    const taskEnergy = this.taskEnergy(task);
    if (!taskEnergy) return 0.5; // Neutral score if task has no energy level

    const slotEnergy = this.slotEnergy(this.localHour(slot.start));
    if (!slotEnergy) return 0.5; // Neutral score if time has no energy level

    // Exact match gets 1.0, adjacent levels get 0.5, opposite levels get 0:
    // heavy work lands in the high-energy hours, light work later.
    const energyLevels: EnergyLevel[] = ["high", "medium", "low"];
    const distance = Math.abs(
      energyLevels.indexOf(taskEnergy) - energyLevels.indexOf(slotEnergy)
    );
    return distance === 0 ? 1 : distance === 1 ? 0.5 : 0;
  }

  private scoreBufferAdequacy(slot: TimeSlot): number {
    if (!slot.hasBufferTime) return 0;
    return 1; // For now, simple boolean score
  }

  private scoreTimePreference(slot: TimeSlot, task: Task): number {
    // If task has a specific time preference, use that
    if (task.preferredTime) {
      const hour = this.localHour(slot.start);
      const preference = task.preferredTime.toLowerCase();
      const ranges = {
        morning: { start: 5, end: 12 },
        afternoon: { start: 12, end: 17 },
        evening: { start: 17, end: 22 },
      };
      const range = ranges[preference as keyof typeof ranges];
      return hour >= range.start && hour < range.end ? 1 : 0;
    }

    // For tasks without specific time preference, favor earlier slots
    const minutesToSlot = differenceInMinutes(slot.start, newDate());
    const daysToSlot = minutesToSlot / (24 * 60);
    // Use ln(2)/7 as decay rate to get exactly 0.5 after 7 days
    return Math.exp(-(Math.log(2) / 7) * daysToSlot); // Decay to 0.5 over a week
  }

  private scoreDeadlineProximity(slot: TimeSlot, task: Task): number {
    if (!task.dueDate) {
      return 0.5; // Neutral score for no due date
    }

    const now = newDate();
    // First calculate how overdue the task is relative to now (fixed reference point)
    const minutesOverdue = -differenceInMinutes(task.dueDate, now);

    if (minutesOverdue > 0) {
      // For overdue tasks:
      // 1. Calculate base score based on how overdue from NOW (1.0 to 2.0)
      const daysOverdue = minutesOverdue / (24 * 60);
      const maxOverdueScore = 2.0;
      const overdueScaleDays = 14; // Two weeks
      const baseScore = Math.min(
        maxOverdueScore,
        1.0 + daysOverdue / overdueScaleDays
      );

      // 2. Apply time penalty for later slots
      const minutesToSlot = differenceInMinutes(slot.start, now);
      const daysToSlot = minutesToSlot / (24 * 60);
      // Penalty increases with slot distance, max 50% reduction at 2 weeks
      const timePenalty = Math.min(0.5, daysToSlot / 14);

      // Apply penalty as a multiplier to preserve relative scoring
      return baseScore * (1 - timePenalty);
    }

    // For future tasks (unchanged)
    const minutesToDeadline = differenceInMinutes(task.dueDate, slot.start);
    const daysToDeadline = minutesToDeadline / (24 * 60);
    const score = Math.min(0.99, Math.exp(-daysToDeadline / 3));

    return score;
  }

  private scoreProjectProximity(slot: TimeSlot, task: Task): number {
    if (!task.projectId || !this.settings.groupByProject) return 0.5;

    const projectTasks = this.scheduledTasks.get(task.projectId);
    if (!projectTasks || projectTasks.length === 0) return 0.5;

    // Find the closest task from the same project
    const hourDistances = projectTasks.map((projectTask) => {
      // Check distance to both start and end of the task
      const distanceToStart = Math.abs(
        differenceInHours(slot.start, projectTask.start)
      );
      const distanceToEnd = Math.abs(
        differenceInHours(slot.end, projectTask.end)
      );
      return Math.min(distanceToStart, distanceToEnd);
    });

    const closestDistance = Math.min(...hourDistances);

    // Score based on proximity (exponential decay)
    // Perfect score (1.0) if within 1 hour
    // 0.7 if within 2 hours
    // 0.5 if within 4 hours
    // Approaches 0 as distance increases
    return Math.exp(-closestDistance / 4);
  }

  private scorePriority(task: Task): number {
    if (!task.priority || task.priority === Priority.NONE) return 0.25;

    // Higher priority tasks get higher scores
    switch (task.priority) {
      case Priority.HIGH:
        return 1.0;
      case Priority.MEDIUM:
        return 0.75;
      case Priority.LOW:
        return 0.5;
      default:
        return 0.25;
    }
  }

  // Getter for scheduledTasks to allow TimeSlotManager to update it
  getScheduledTasks(): Map<string, ProjectTask[]> {
    return this.scheduledTasks;
  }
}
