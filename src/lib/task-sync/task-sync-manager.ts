import { hasChosenDay, pairAfterSync } from "@/services/scheduling/day-floor";

/**
 * TaskSyncManager
 *
 * Central service to coordinate task synchronization across multiple providers.
 * This class is responsible for:
 * - Initializing providers based on their type
 * - Managing sync operations for task lists
 * - Handling task operations that trigger syncs
 * - Resolving conflicts between local and remote tasks
 */
import {
  TaskProvider as DbTaskProvider,
  Prisma,
  Task,
  TaskListMapping,
} from "@prisma/client";

import { calendarProviderNeedsReconnect } from "@/lib/calendar-connection-status";
import { newDate } from "@/lib/date-utils";
import { normalizeUserTimeZone } from "@/lib/habit-completion-date";
import { logger } from "@/lib/logger";
// Import utility to get Microsoft Graph client
import { getMsGraphClient } from "@/lib/outlook-utils";
import { prisma } from "@/lib/prisma";
import { nextSyncAttemptAfterFailure } from "@/lib/sync-backoff";
import { schedulePushTaskBlock } from "@/lib/task-block-push";

import { TaskStatus } from "@/types/task";

import { FieldMapper } from "./field-mapper";
import { CalDAVFieldMapper } from "./providers/caldav-field-mapper";
import { CalDAVTaskProvider } from "./providers/caldav-provider";
import { GoogleFieldMapper } from "./providers/google-field-mapper";
import { OutlookFieldMapper } from "./providers/outlook-field-mapper";
// Import provider implementations
import { OutlookTaskProvider } from "./providers/outlook-provider";
import {
  ExternalTask,
  TaskProviderInterface,
} from "./providers/task-provider.interface";
import { TaskChangeTracker } from "./task-change-tracker";
import { SyncResult, TaskWithSync } from "./types";

const LOG_SOURCE = "TaskSyncManager";

function externalTaskSyncKey(externalListId: string, externalTaskId: string) {
  return `${externalListId}\u0000${externalTaskId}`;
}

type MappedList = TaskListMapping & { provider: DbTaskProvider };

/**
 * The tasks of the mapped project, and those imported from this list that the
 * person has since moved to another one: looked for only in the project, a moved
 * task was imported a second time.
 */
function importedOrInProject(mapping: MappedList): Prisma.TaskWhereInput {
  return {
    OR: [
      { projectId: mapping.projectId },
      {
        userId: mapping.provider.userId,
        source: mapping.provider.type,
        externalListId: mapping.externalListId,
      },
    ],
  };
}

/** Where a task was imported twice, the lookup keeps the mapped project's. */
function mappedProjectLast(
  mapping: MappedList,
  tasks: TaskWithSync[]
): TaskWithSync[] {
  const rank = (task: TaskWithSync) =>
    Number(task.projectId === mapping.projectId);
  return tasks.sort((a, b) => rank(a) - rank(b));
}

/**
 * What an import writes: the fields the merge took from the provider. The rest
 * of the row was read before the provider was asked, so writing it back would
 * undo what the person changed meanwhile. The project is theirs to choose.
 */
function incomingFields(
  merged: Partial<Task>,
  incoming: Partial<Task>
): Prisma.TaskUncheckedUpdateInput {
  return Object.fromEntries(
    Object.entries(incoming).filter(
      ([key, value]) =>
        key !== "projectId" && merged[key as keyof Task] === value
    )
  );
}

/** A date moved by the provider also moves a day chosen in the app (`day-floor`). */
async function incomingDay(
  local: { dueDate?: Date | null; availableFrom?: Date | null },
  incoming: Partial<Task>,
  userId: string
): Promise<Prisma.TaskUncheckedUpdateInput> {
  const current = {
    dueDate: local.dueDate ?? null,
    availableFrom: local.availableFrom ?? null,
  };
  if (incoming.dueDate === undefined || !hasChosenDay(current)) return {};
  const settings = await prisma.userSettings.findUnique({
    where: { userId },
    select: { timeZone: true },
  });
  const pair = pairAfterSync(
    current,
    incoming.dueDate,
    normalizeUserTimeZone(settings?.timeZone)
  );
  return pair === undefined ? {} : { availableFrom: pair };
}

/**
 * Options for conflict resolution
 */
export type ConflictResolution =
  | { strategy: "USE_LOCAL" }
  | { strategy: "USE_REMOTE" }
  | { strategy: "MERGE"; fields: Record<string, "LOCAL" | "REMOTE"> };

export class TaskSyncManager {
  /**
   * Get an appropriate field mapper for a provider type
   *
   * @param providerType The type of provider
   * @returns A field mapper for the provider
   */
  getFieldMapper(providerType: string): FieldMapper {
    switch (providerType.toUpperCase()) {
      case "OUTLOOK":
        return new OutlookFieldMapper();
      case "GOOGLE":
        return new GoogleFieldMapper();
      case "CALDAV":
        return new CalDAVFieldMapper();
      // Add cases for other provider types
      default:
        return new FieldMapper();
    }
  }

  /**
   * Initialize a provider based on its type
   *
   * @param providerId The database ID of the provider
   * @returns A provider instance implementing TaskProviderInterface
   */
  async getProvider(providerId: string): Promise<TaskProviderInterface> {
    // Fetch provider details from database
    const dbProvider = await prisma.taskProvider.findUnique({
      where: { id: providerId },
      include: {
        // We need to check the account schema
        account: true,
      },
    });

    if (!dbProvider) {
      throw new Error(`Provider not found: ${providerId}`);
    }

    // Initialize the appropriate provider based on type
    // This will be expanded as we add more provider implementations
    switch (dbProvider.type) {
      case "OUTLOOK":
        if (!dbProvider.accountId) {
          throw new Error(
            `Missing account ID for Outlook provider ${providerId}`
          );
        }
        // Get Microsoft Graph client for the account
        const client = await getMsGraphClient(dbProvider.accountId);
        return new OutlookTaskProvider(client, dbProvider.accountId);
      case "GOOGLE":
        if (!dbProvider.accountId || !dbProvider.account?.userId) {
          throw new Error(
            `Missing account information for Google provider ${providerId}`
          );
        }
        // Lazy import to avoid increasing startup cost
        const { getGoogleTasksClient, GoogleTaskProvider } = await import(
          "@/lib/task-sync/providers/google-provider"
        );
        const googleClient = await getGoogleTasksClient(
          dbProvider.accountId,
          dbProvider.account.userId
        );
        return new GoogleTaskProvider(
          googleClient,
          dbProvider.accountId,
          dbProvider.account.userId
        );
      case "CALDAV":
        if (!dbProvider.account) {
          throw new Error(`Missing account for CalDAV provider ${providerId}`);
        }
        // Defense-in-depth: only use the account's CalDAV credentials if the
        // account is actually owned by the provider's user and is a CalDAV
        // account. A provider row's accountId is client-supplied at creation,
        // so without this check a row could point at another user's
        // ConnectedAccount and leak its CalDAV URL/password (issue #144 review).
        if (
          dbProvider.account.userId !== dbProvider.userId ||
          dbProvider.account.provider !== "CALDAV"
        ) {
          throw new Error(
            `CalDAV provider ${providerId} is not linked to a CalDAV account owned by the user`
          );
        }
        return new CalDAVTaskProvider(dbProvider.account);
      default:
        throw new Error(`Unsupported provider type: ${dbProvider.type}`);
    }
  }

  /**
   * Synchronize tasks for a specific mapping between a project and external task list
   *
   * @param mapping The TaskListMapping to sync with its provider
   * @returns Result of the sync operation
   */
  async syncTaskList(
    mappingId: string | (TaskListMapping & { provider: DbTaskProvider }),
    options: { direction?: "incoming" | "bidirectional" } = {}
  ): Promise<SyncResult> {
    let mapping: TaskListMapping & { provider: DbTaskProvider };

    // If mappingId is a string, fetch the mapping with its provider
    if (typeof mappingId === "string") {
      const foundMapping = await prisma.taskListMapping.findUnique({
        where: { id: mappingId },
        include: { provider: true },
      });

      if (!foundMapping) {
        throw new Error(`Task list mapping not found: ${mappingId}`);
      }

      mapping = foundMapping;
    } else {
      // If mappingId is already a mapping object, use it directly
      mapping = mappingId;
    }

    // Initialize sync result
    const result: SyncResult = {
      mappingId: mapping.id,
      providerId: mapping.providerId,
      providerType: mapping.provider.type,
      success: false,
      imported: 0,
      updated: 0,
      deleted: 0,
      skipped: 0,
      direction: "bidirectional",
      errors: [],
    };

    try {
      // Update the mapping status
      await prisma.taskListMapping.update({
        where: { id: mapping.id },
        data: {
          syncStatus: "SYNCING",
          lastError: null,
        },
      });

      const provider = await this.getProvider(mapping.providerId);
      const fieldMapper = this.getFieldMapper(mapping.provider.type);

      // Get the tracker instance
      const tracker = new TaskChangeTracker();

      // Import-only providers (e.g. CalDAV) cannot accept write-back, so run an
      // incoming-only path that pulls external -> local and never pushes local
      // changes or deletes local tasks based on a possibly-partial external read.
      if (
        provider.supportsWriteBack?.() === false ||
        options.direction === "incoming"
      ) {
        result.direction = "incoming";
        await this.syncIncomingOnly(provider, mapping, result, fieldMapper);
      } else {
        // Implement true bidirectional sync
        await this.syncBidirectional(
          provider,
          mapping,
          result,
          fieldMapper,
          tracker
        );
      }

      // Per-task failures are collected, not thrown. When nothing succeeded and
      // at least one task failed (a provider outage, a broken field mapping),
      // the list is not healthy: record the error and keep the backoff.
      const nothingSucceeded =
        result.imported + result.updated + result.deleted === 0;
      if (result.errors.length > 0 && nothingSucceeded) {
        const summary = `All ${result.errors.length} task(s) failed to sync: ${result.errors[0].error}`;
        await prisma.taskListMapping.update({
          where: { id: mapping.id },
          data: {
            syncStatus: "ERROR",
            lastError: summary,
            syncFailureCount: { increment: 1 },
            nextSyncAttemptAt: nextSyncAttemptAfterFailure(
              newDate(),
              (mapping.syncFailureCount ?? 0) + 1,
              false
            ),
          },
        });
        result.success = false;
        return result;
      }

      // Update the mapping with success status
      await prisma.taskListMapping.update({
        where: { id: mapping.id },
        data: {
          lastSyncedAt: newDate(),
          syncStatus: "OK",
          lastError: null,
          syncFailureCount: 0,
          nextSyncAttemptAt: null,
        },
      });

      result.success = true;

      return result;
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : "Unknown error";

      logger.error(
        `Sync failed for task list ${mapping.externalListName}`,
        {
          mappingId: mapping.id,
          error: errorMessage,
        },
        LOG_SOURCE
      );

      // Update the mapping with error status
      await prisma.taskListMapping.update({
        where: { id: mapping.id },
        data: {
          syncStatus: "ERROR",
          lastError: errorMessage,
          syncFailureCount: { increment: 1 },
          nextSyncAttemptAt: nextSyncAttemptAfterFailure(
            newDate(),
            (mapping.syncFailureCount ?? 0) + 1,
            calendarProviderNeedsReconnect(error)
          ),
        },
      });

      result.errors.push({
        taskId: "general",
        error: errorMessage,
      });
      throw error;
    }
  }

  /**
   * Synchronize all task lists for a user
   *
   * @param userId The ID of the user
   * @returns Results of all sync operations
   */
  async syncAllForUser(userId: string): Promise<SyncResult[]> {
    const results: SyncResult[] = [];

    try {
      // Get all active mappings for the user
      const mappings = await prisma.taskListMapping.findMany({
        where: {
          provider: {
            userId,
            enabled: true,
            syncEnabled: true,
          },
        },
        include: { provider: true },
      });

      // Sync each mapping
      for (const mapping of mappings) {
        try {
          const result = await this.syncTaskList(mapping);
          results.push(result);
        } catch (error) {
          logger.error(
            `Failed to sync mapping ${mapping.id}`,
            {
              error: error instanceof Error ? error.message : "Unknown error",
            },
            LOG_SOURCE
          );

          results.push({
            mappingId: mapping.id,
            providerId: mapping.providerId,
            providerType: "", // Will be filled in by syncTaskList if it gets far enough
            success: false,
            imported: 0,
            updated: 0,
            deleted: 0,
            skipped: 0,
            direction: "bidirectional",
            errors: [
              {
                taskId: "general",
                error: error instanceof Error ? error.message : "Unknown error",
              },
            ],
          });
        }
      }

      return results;
    } catch (error) {
      logger.error(
        `Failed to sync all providers for user ${userId}`,
        {
          error: error instanceof Error ? error.message : "Unknown error",
        },
        LOG_SOURCE
      );

      throw error;
    }
  }

  /**
   * Incoming-only sync for import-only providers (e.g. CalDAV, GitHub issue
   * #144). Pulls external tasks into the local project: updates linked local
   * tasks from their external counterpart and creates local tasks for new
   * external ones. It deliberately does NOT push local changes to the external
   * service and does NOT delete local tasks that are absent from the external
   * read - a transient or partial read must never destroy previously imported
   * data, and the provider cannot accept write-back anyway.
   *
   * @param provider The (import-only) task provider
   * @param mapping The task list mapping
   * @param result The sync result tracker
   * @param fieldMapper The field mapper for this provider type
   */
  private async syncIncomingOnly(
    provider: TaskProviderInterface,
    mapping: TaskListMapping & { provider: DbTaskProvider },
    result: SyncResult,
    fieldMapper: FieldMapper
  ): Promise<void> {
    const tracker = new TaskChangeTracker();
    const project = await prisma.project.findUnique({
      where: { id: mapping.projectId },
      select: { workspaceId: true },
    });
    const workspaceId = project?.workspaceId ?? null;

    // Local tasks already linked to this exact provider list. External task IDs
    // are not globally unique across lists: CalDAV collections can contain the
    // same VTODO UID, and other providers can reuse IDs per list.
    const localTasks = mappedProjectLast(
      mapping,
      (await prisma.task.findMany({
        where: importedOrInProject(mapping),
        include: { tags: true, project: true },
      })) as unknown as TaskWithSync[]
    );

    const localTaskByExternalId = new Map(
      localTasks
        .filter(
          (t) =>
            t.externalTaskId &&
            t.source === mapping.provider.type &&
            t.externalListId === mapping.externalListId
        )
        .map((t) => [
          externalTaskSyncKey(
            mapping.externalListId,
            t.externalTaskId as string
          ),
          t,
        ])
    );

    const externalTasks = await provider.getTasks(mapping.externalListId);

    for (const externalTask of externalTasks) {
      try {
        const localTask = localTaskByExternalId.get(
          externalTaskSyncKey(mapping.externalListId, externalTask.id)
        );

        if (localTask) {
          if (localTask.isArchived) {
            result.skipped++;
            continue;
          }
          // Update the existing local task from the external version, preserving
          // local-owned fields via the field mapper's merge rules.
          const mappedExternalTask = fieldMapper.mapToInternalTask(
            externalTask,
            mapping.projectId
          );
          const mergedData = fieldMapper.mergeTaskData(
            localTask,
            mappedExternalTask
          );
          await prisma.task.update({
            where: { id: localTask.id },
            data: {
              ...incomingFields(mergedData, mappedExternalTask),
              ...(await incomingDay(
                localTask,
                mappedExternalTask,
                mapping.provider.userId
              )),
              externalUpdatedAt: externalTask.lastModified
                ? newDate(externalTask.lastModified)
                : externalTask.lastModifiedDateTime
                  ? newDate(externalTask.lastModifiedDateTime)
                  : newDate(),
              lastSyncedAt: newDate(),
              syncStatus: "SYNCED",
              // Hash the merged (post-update) data so the stored hash reflects
              // what was actually written, not the pre-merge snapshot.
              syncHash: tracker.generateTaskHash(mergedData),
            },
          });

          result.updated++;
        } else {
          // Guard against creating a duplicate if a concurrent/previous sync
          // already imported this external task after our snapshot was taken.
          // (This narrows but does not fully close the race; the engine has no
          // DB-level unique constraint on external task identity.)
          const existing = await prisma.task.findFirst({
            where: {
              userId: mapping.provider.userId,
              source: mapping.provider.type,
              externalListId: mapping.externalListId,
              externalTaskId: externalTask.id,
            },
            select: { id: true },
          });
          if (existing) {
            result.skipped++;
            continue;
          }

          // Create a new local task for this external task.
          const internalTask = fieldMapper.mapToInternalTask(
            externalTask,
            mapping.projectId
          );

          await prisma.task.create({
            data: {
              title: internalTask.title || "Untitled Task",
              description: internalTask.description,
              status: internalTask.status || TaskStatus.TODO,
              dueDate: internalTask.dueDate,
              startDate: internalTask.startDate,
              duration: internalTask.duration,
              priority: internalTask.priority,
              energyLevel: internalTask.energyLevel,
              preferredTime: internalTask.preferredTime,
              // External-owned completion state: an imported already-completed
              // VTODO must carry its completion timestamp from the first import.
              completedAt: internalTask.completedAt,
              isRecurring: internalTask.isRecurring || false,
              recurrenceRule: internalTask.recurrenceRule,
              isAutoScheduled: mapping.isAutoScheduled,
              scheduleLocked: false,
              source: mapping.provider.type,
              externalListId: mapping.externalListId,
              externalTaskId: externalTask.id,
              lastSyncedAt: newDate(),
              syncStatus: "SYNCED",
              userId: mapping.provider.userId,
              workspaceId,
              assigneeId: mapping.provider.userId,
              projectId: mapping.projectId,
              ...(workspaceId && {
                activities: {
                  create: {
                    workspaceId,
                    actorId: mapping.provider.userId,
                    action: "IMPORTED",
                  },
                },
              }),
              externalUpdatedAt: externalTask.lastModified
                ? newDate(externalTask.lastModified)
                : externalTask.lastModifiedDateTime
                  ? newDate(externalTask.lastModifiedDateTime)
                  : newDate(),
              syncHash: tracker.generateTaskHash({
                title: internalTask.title,
                description: internalTask.description,
                status: internalTask.status,
                dueDate: internalTask.dueDate,
              }),
            },
          });

          result.imported++;
        }
      } catch (error) {
        result.errors.push({
          taskId: externalTask.id,
          error: error instanceof Error ? error.message : "Unknown error",
        });
        result.skipped++;
      }
    }
  }

  /**
   * Bidirectional sync implementation that compares timestamps
   * to determine which version (local or external) is more recent
   *
   * @param provider The task provider
   * @param mapping The task list mapping
   * @param result The sync result tracker
   * @param fieldMapper The field mapper for this provider type
   * @param tracker The change tracker
   */
  private async syncBidirectional(
    provider: TaskProviderInterface,
    mapping: TaskListMapping & { provider: DbTaskProvider },
    result: SyncResult,
    fieldMapper: FieldMapper,
    tracker: TaskChangeTracker
  ): Promise<void> {
    try {
      const project = await prisma.project.findUnique({
        where: { id: mapping.projectId },
        select: { workspaceId: true },
      });
      const workspaceId = project?.workspaceId ?? null;
      // Step 1: Fetch tasks from both sources
      const localTasks = (
        await prisma.task.findMany({
          where: importedOrInProject(mapping),
          include: {
            tags: true,
            project: true,
          },
        })
      ).map((task) => ({
        ...task,
        tags: task.tags || [],
        project: task.project || null,
        isRecurring: task.isRecurring || false,
        isAutoScheduled: task.isAutoScheduled || false,
        scheduleLocked: task.scheduleLocked || false,
      })) as unknown as TaskWithSync[];
      mappedProjectLast(mapping, localTasks);

      // Create lookup maps for tasks
      // We'll use localTaskByExternalId to find local tasks by their external ID
      const localTaskByExternalId = new Map(
        localTasks
          .filter(
            (t) =>
              t.externalTaskId &&
              t.source === mapping.provider.type &&
              t.externalListId === mapping.externalListId
          )
          .map((t) => [
            externalTaskSyncKey(
              mapping.externalListId,
              t.externalTaskId as string
            ),
            t,
          ])
      );

      // Unlinked local tasks (tasks without external IDs that may need to be linked)
      let localUnlinkedTasks = localTasks.filter(
        (task) =>
          !task.isArchived &&
          task.projectId === mapping.projectId &&
          (!task.externalTaskId || task.source !== mapping.provider.type)
      );

      // Step 2: Handle unsynced local changes first
      const changes = await tracker.getUnsyncedChanges(mapping.id);

      if (changes.length > 0) {
        const successfulChanges: string[] = [];
        // Keep track of tasks that were processed by CREATE changes
        const processedTaskIds = new Set<string>();

        for (const change of changes) {
          try {
            if (change.changeType === "CREATE") {
              await this.processCreateChange(
                change.taskId,
                provider,
                mapping,
                fieldMapper
              );
              processedTaskIds.add(change.taskId);
              result.imported++;
            } else if (change.changeType === "UPDATE") {
              await this.processUpdateChange(
                change.taskId,
                provider,
                mapping,
                fieldMapper
              );
              result.updated++;
            } else if (change.changeType === "DELETE") {
              await this.processDeleteChange(change);
              result.deleted++;
            }

            successfulChanges.push(change.id);
          } catch (error) {
            result.errors.push({
              taskId: change.taskId,
              error: error instanceof Error ? error.message : "Unknown error",
            });
            result.skipped++;
          }
        }

        // Mark changes as synced
        if (successfulChanges.length > 0) {
          await tracker.markAsSynced(successfulChanges);
        }

        // Refresh local tasks data if we processed any changes
        if (processedTaskIds.size > 0) {
          // Get the updated task data for tasks we just processed
          const refreshedTasks = await prisma.task.findMany({
            where: {
              id: {
                in: Array.from(processedTaskIds),
              },
            },
            include: {
              tags: true,
              project: true,
            },
          });

          // Converted refreshed tasks to TaskWithSync
          const refreshedTasksWithSync = refreshedTasks.map((task) => ({
            ...task,
            tags: task.tags || [],
            project: task.project || null,
            isRecurring: task.isRecurring || false,
            isAutoScheduled: task.isAutoScheduled || false,
            scheduleLocked: task.scheduleLocked || false,
          })) as unknown as TaskWithSync[];

          // Update the localTaskByExternalId map with refreshed data
          for (const task of refreshedTasksWithSync) {
            if (
              task.externalTaskId &&
              task.source === mapping.provider.type &&
              task.externalListId === mapping.externalListId
            ) {
              localTaskByExternalId.set(
                externalTaskSyncKey(
                  mapping.externalListId,
                  task.externalTaskId
                ),
                task
              );
            }
          }

          // Remove processed tasks from localUnlinkedTasks
          localUnlinkedTasks = localUnlinkedTasks.filter(
            (task) => !processedTaskIds.has(task.id)
          );
        }
      }

      const externalTasks = await provider.getTasks(mapping.externalListId);
      // Step 3: Process each external task
      for (const externalTask of externalTasks) {
        try {
          // Find corresponding local task
          const localTask = localTaskByExternalId.get(
            externalTaskSyncKey(mapping.externalListId, externalTask.id)
          );

          if (localTask) {
            if (localTask.isArchived) {
              result.skipped++;
              continue;
            }
            // Task exists in both systems - resolve based on update timestamps
            await this.resolveTaskConflict(
              localTask,
              externalTask,
              provider,
              mapping,
              fieldMapper
            );
            result.updated++;
          } else {
            // External task not found locally - check if it matches an unlinked local task
            const matchedTask = this.findMatchingLocalTask(
              externalTask,
              localUnlinkedTasks
            );

            if (matchedTask) {
              // Link the local task to the external one
              await this.linkTasks(
                matchedTask,
                externalTask,
                mapping,
                provider.getType()
              );

              // Remove from unlinked collection to prevent double-processing
              const index = localUnlinkedTasks.indexOf(matchedTask);
              if (index !== -1) {
                localUnlinkedTasks.splice(index, 1);
              }

              result.updated++;
            } else {
              // Create a new local task for this external task
              const internalTask = fieldMapper.mapToInternalTask(
                externalTask,
                mapping.projectId
              );

              await prisma.task.create({
                data: {
                  title: internalTask.title || "Untitled Task",
                  description: internalTask.description,
                  status: internalTask.status || TaskStatus.TODO,
                  dueDate: internalTask.dueDate,
                  startDate: internalTask.startDate,
                  duration: internalTask.duration,
                  priority: internalTask.priority,
                  energyLevel: internalTask.energyLevel,
                  preferredTime: internalTask.preferredTime,
                  isRecurring: internalTask.isRecurring || false,
                  recurrenceRule: internalTask.recurrenceRule,
                  isAutoScheduled: mapping.isAutoScheduled,
                  scheduleLocked: false,
                  source: mapping.provider.type,
                  externalListId: mapping.externalListId,
                  externalTaskId: externalTask.id,
                  lastSyncedAt: newDate(),
                  syncStatus: "SYNCED",
                  userId: mapping.provider.userId,
                  workspaceId,
                  assigneeId: mapping.provider.userId,
                  projectId: mapping.projectId,
                  ...(workspaceId && {
                    activities: {
                      create: {
                        workspaceId,
                        actorId: mapping.provider.userId,
                        action: "IMPORTED",
                      },
                    },
                  }),
                  externalUpdatedAt: externalTask.lastModified
                    ? newDate(externalTask.lastModified)
                    : externalTask.lastModifiedDateTime
                      ? newDate(externalTask.lastModifiedDateTime)
                      : new Date(),
                  syncHash: tracker.generateTaskHash({
                    title: internalTask.title,
                    description: internalTask.description,
                    status: internalTask.status,
                    dueDate: internalTask.dueDate,
                  }),
                },
              });

              result.imported++;
            }
          }
        } catch (error) {
          result.errors.push({
            taskId: externalTask.id,
            error: error instanceof Error ? error.message : "Unknown error",
          });
          result.skipped++;
        }
      }

      // Step 4: Process unlinked local tasks to create in external system
      for (const localTask of localUnlinkedTasks) {
        try {
          // Skip tasks that have a source set but not matching this provider
          if (localTask.source && localTask.source !== mapping.provider.type) {
            continue;
          }

          // Create in external system
          const externalTask = fieldMapper.mapToExternalTask(localTask);
          const createdTask = await provider.createTask(
            mapping.externalListId,
            externalTask
          );

          // Update local task with external reference
          await prisma.task.update({
            where: { id: localTask.id },
            data: {
              externalTaskId: createdTask.id,
              externalListId: mapping.externalListId,
              source: mapping.provider.type,
              lastSyncedAt: newDate(),
              syncStatus: "SYNCED",
              externalUpdatedAt: createdTask.lastModified
                ? newDate(createdTask.lastModified)
                : createdTask.lastModifiedDateTime
                  ? newDate(createdTask.lastModifiedDateTime)
                  : new Date(),
              syncHash: tracker.generateTaskHash(localTask),
            },
          });

          result.imported++;
        } catch (error) {
          result.errors.push({
            taskId: localTask.id,
            error: error instanceof Error ? error.message : "Unknown error",
          });
          result.skipped++;
        }
      }

      // Step 5: Handle tasks that exist locally but have been deleted externally
      // Get all local tasks with external IDs from this provider
      const localTaskKeys = new Set(localTaskByExternalId.keys());
      const externalTaskKeys = new Set(
        externalTasks.map((task) =>
          externalTaskSyncKey(mapping.externalListId, task.id)
        )
      );

      // Find tasks that exist locally but not externally
      const deletedTaskKeys = Array.from(localTaskKeys).filter(
        (key) => !externalTaskKeys.has(key)
      );

      for (const key of deletedTaskKeys) {
        const localTask = localTaskByExternalId.get(key);
        if (!localTask) continue;
        // Moved to a project of the person's own: theirs to keep, whatever
        // happens to it at the provider.
        if (localTask.projectId !== mapping.projectId) continue;

        try {
          // Check if this task was recently modified locally
          const recentChanges = await prisma.taskChange.findMany({
            where: {
              taskId: localTask.id,
              timestamp: {
                gte: new Date(Date.now() - 24 * 60 * 60 * 1000), // Last 24 hours
              },
            },
            orderBy: {
              timestamp: "desc",
            },
          });

          // If we have recent local changes, don't delete the task
          // This means the task was actively being used in FC
          if (recentChanges.length > 0) {
            continue;
          }

          // Preserve a recoverable tombstone instead of destroying the local
          // task when it disappears from the provider.
          await prisma.task.update({
            where: { id: localTask.id },
            data: {
              isArchived: true,
              archivedAt: newDate(),
              scheduledStart: null,
              scheduledEnd: null,
              scheduleLocked: false,
              ...(localTask.workspaceId && {
                activities: {
                  create: {
                    workspaceId: localTask.workspaceId,
                    actorId: mapping.provider.userId,
                    action: "ARCHIVED_BY_SYNC",
                  },
                },
              }),
            },
          });
          const schedulingUserId =
            localTask.assigneeId ?? mapping.provider.userId;
          await prisma.scheduledBlock.deleteMany({
            where: { taskId: localTask.id, userId: schedulingUserId },
          });
          schedulePushTaskBlock(schedulingUserId, localTask.id);

          result.deleted++;
        } catch (error) {
          result.errors.push({
            taskId: localTask.id,
            error: error instanceof Error ? error.message : "Unknown error",
          });
          result.skipped++;
        }
      }
    } catch (error) {
      logger.error(
        `Failed to sync bidirectionally`,
        {
          mappingId: mapping.id,
          error: error instanceof Error ? error.message : "Unknown error",
        },
        LOG_SOURCE
      );

      throw error;
    }
  }

  /**
   * Process a CREATE change
   */
  private async processCreateChange(
    taskId: string,
    provider: TaskProviderInterface,
    mapping: TaskListMapping & { provider: DbTaskProvider },
    fieldMapper: FieldMapper
  ): Promise<void> {
    if (taskId === null) return; // This can happen if the task was deleted
    // Get the task details
    const task = await prisma.task.findUnique({
      where: { id: taskId },
      include: {
        tags: true,
        project: true,
      },
    });

    if (!task) {
      throw new Error(`Task ${taskId} not found for CREATE change`);
    }

    if (task.isArchived) return;

    // Convert to TaskWithSync
    const taskWithSync = {
      ...task,
      tags: task.tags || [],
      project: task.project || null,
      isRecurring: task.isRecurring || false,
      isAutoScheduled: task.isAutoScheduled || false,
      scheduleLocked: task.scheduleLocked || false,
    } as unknown as TaskWithSync;

    // Skip tasks that already have an external ID for this provider
    if (
      taskWithSync.externalTaskId &&
      taskWithSync.source === mapping.provider.type
    ) {
      return;
    }

    // Convert to the provider's format
    const taskToCreate = fieldMapper.mapToExternalTask(taskWithSync);

    // Create the task in the external system
    const createdTask = await provider.createTask(
      mapping.externalListId,
      taskToCreate
    );

    // Update the local task with the external ID
    await prisma.task.update({
      where: { id: task.id },
      data: {
        externalTaskId: createdTask.id,
        externalListId: mapping.externalListId,
        source: mapping.provider.type,
        externalUpdatedAt: createdTask.lastModified
          ? newDate(createdTask.lastModified)
          : createdTask.lastModifiedDateTime
            ? newDate(createdTask.lastModifiedDateTime)
            : new Date(),
        lastSyncedAt: newDate(),
        syncStatus: "SYNCED",
        syncHash: new TaskChangeTracker().generateTaskHash(taskWithSync),
      },
    });
  }

  /**
   * Process an UPDATE change
   */
  private async processUpdateChange(
    taskId: string,
    provider: TaskProviderInterface,
    mapping: TaskListMapping & { provider: DbTaskProvider },
    fieldMapper: FieldMapper
  ): Promise<void> {
    if (taskId === null) return; // This can happen if the task was deleted
    // Get the task details
    const task = await prisma.task.findUnique({
      where: { id: taskId },
      include: {
        tags: true,
        project: true,
      },
    });

    if (!task) {
      throw new Error(`Task ${taskId} not found for UPDATE change`);
    }

    if (task.isArchived) return;

    // Convert to TaskWithSync
    const taskWithSync = {
      ...task,
      tags: task.tags || [],
      project: task.project || null,
      isRecurring: task.isRecurring || false,
      isAutoScheduled: task.isAutoScheduled || false,
      scheduleLocked: task.scheduleLocked || false,
    } as unknown as TaskWithSync;

    // Skip tasks that don't have an external ID in this list: one moved here
    // from another list belongs to that one
    if (
      !taskWithSync.externalTaskId ||
      taskWithSync.source !== mapping.provider.type ||
      taskWithSync.externalListId !== mapping.externalListId
    ) {
      return;
    }

    // Map the local task to the provider's format
    const taskToUpdate = fieldMapper.mapToExternalTaskUpdates(taskWithSync);

    // Update the task in the external system
    const updatedTask = await provider.updateTask(
      mapping.externalListId,
      taskWithSync.externalTaskId as string,
      taskToUpdate
    );

    // Update the local task with sync metadata
    await prisma.task.update({
      where: { id: task.id },
      data: {
        externalUpdatedAt: updatedTask.lastModified
          ? newDate(updatedTask.lastModified)
          : updatedTask.lastModifiedDateTime
            ? newDate(updatedTask.lastModifiedDateTime)
            : new Date(),
        lastSyncedAt: newDate(),
        syncStatus: "SYNCED",
        syncHash: new TaskChangeTracker().generateTaskHash(taskWithSync),
      },
    });
  }

  /**
   * Process a DELETE change
   */
  private async processDeleteChange(change: {
    id: string;
    taskId: string | null;
    changeData?: Record<string, unknown> | null;
  }): Promise<void> {
    const changeData = (change.changeData ?? {}) as Record<string, unknown>;
    const externalTaskId = changeData.externalTaskId as string | undefined;
    const externalListId = changeData.externalListId as string | undefined;
    // Skip tasks that don't have an external ID for this provider
    if (!externalTaskId || !externalListId) {
      return;
    }

    // Legacy DELETE changes are acknowledged without propagating irreversible
    // removal to the provider. Current archive operations are tracked as
    // UPDATE changes and remain recoverable locally.
    logger.info(
      "Skipped irreversible provider task deletion",
      { changeId: change.id, externalListId, externalTaskId },
      LOG_SOURCE
    );
  }

  /**
   * Find a matching local task based on title and other properties
   */
  private findMatchingLocalTask(
    externalTask: ExternalTask,
    localTasks: TaskWithSync[]
  ): TaskWithSync | undefined {
    // Find a match based on title (case-insensitive) as the primary match criteria
    return localTasks.find((localTask) => {
      const titleMatch =
        localTask.title.toLowerCase() ===
        (externalTask.title || "").toLowerCase();

      // Use due date as a secondary match criterion
      let dueDateMatch = true;
      if (localTask.dueDate && externalTask.dueDate) {
        const localDate = newDate(localTask.dueDate)
          .toISOString()
          .split("T")[0];
        const externalDate = newDate(externalTask.dueDate)
          .toISOString()
          .split("T")[0];
        dueDateMatch = localDate === externalDate;
      }

      return titleMatch && dueDateMatch;
    });
  }

  /**
   * Link a local task to an external task
   */
  private async linkTasks(
    localTask: TaskWithSync,
    externalTask: ExternalTask,
    mapping: TaskListMapping & { provider: DbTaskProvider },
    providerType: string
  ): Promise<void> {
    await prisma.task.update({
      where: { id: localTask.id },
      data: {
        externalTaskId: externalTask.id,
        externalListId: mapping.externalListId,
        source: providerType,
        lastSyncedAt: newDate(),
        syncStatus: "SYNCED",
        externalUpdatedAt: externalTask.lastModified
          ? newDate(externalTask.lastModified)
          : externalTask.lastModifiedDateTime
            ? newDate(externalTask.lastModifiedDateTime)
            : new Date(),
      },
    });
  }

  /**
   * Resolve conflicts between local and external task versions
   */
  private async resolveTaskConflict(
    localTask: TaskWithSync,
    externalTask: ExternalTask,
    provider: TaskProviderInterface,
    mapping: TaskListMapping & { provider: DbTaskProvider },
    fieldMapper: FieldMapper
  ): Promise<void> {
    // Get timestamps to compare
    const localUpdatedAt = localTask.updatedAt;
    const externalUpdatedAt = externalTask.lastModified
      ? newDate(externalTask.lastModified)
      : externalTask.lastModifiedDateTime
        ? newDate(externalTask.lastModifiedDateTime)
        : new Date();

    // Map external task to internal format
    const mappedExternalTask = fieldMapper.mapToInternalTask(
      externalTask,
      mapping.projectId
    );

    // Compare timestamps to decide which version to use
    if (
      !localTask.externalUpdatedAt ||
      (externalUpdatedAt && externalUpdatedAt > localTask.externalUpdatedAt)
    ) {
      // External is newer - update local with external data
      // But preserve any local fields that weren't changed in external

      // Merge the tasks
      const mergedData = fieldMapper.mergeTaskData(
        localTask,
        mappedExternalTask
      );

      // Update local task with the merged data
      await prisma.task.update({
        where: { id: localTask.id },
        data: {
          ...incomingFields(mergedData, mappedExternalTask),
          ...(await incomingDay(
            localTask,
            mappedExternalTask,
            mapping.provider.userId
          )),
          externalUpdatedAt: externalUpdatedAt,
          lastSyncedAt: newDate(),
          syncStatus: "SYNCED",
          syncHash: new TaskChangeTracker().generateTaskHash(localTask),
        },
      });
    } else if (
      // A task moved out of the mapped project takes updates, but sends none.
      localTask.projectId === mapping.projectId &&
      localUpdatedAt > (localTask.externalUpdatedAt || new Date(0))
    ) {
      // Local is newer - update external with local data
      logger.debug(
        `Local task ${localTask.id} is newer, updating external task`,
        {
          localUpdatedAt: localTask.updatedAt.toISOString(),
          externalUpdatedAt: externalUpdatedAt.toISOString(),
          taskId: localTask.id,
          externalTaskId: localTask.externalTaskId || null,
        },
        LOG_SOURCE
      );

      // Update the external task with the local data
      const updatedTask = await provider.updateTask(
        mapping.externalListId,
        localTask.externalTaskId as string,
        fieldMapper.mapToExternalTaskUpdates(localTask)
      );

      // Update local task's external metadata
      await prisma.task.update({
        where: { id: localTask.id },
        data: {
          externalUpdatedAt: updatedTask.lastModified
            ? newDate(updatedTask.lastModified)
            : updatedTask.lastModifiedDateTime
              ? newDate(updatedTask.lastModifiedDateTime)
              : new Date(),
          lastSyncedAt: newDate(),
          syncStatus: "SYNCED",
          syncHash: new TaskChangeTracker().generateTaskHash(localTask),
        },
      });
    }
    // If timestamps are equal, no update needed
  }
}
