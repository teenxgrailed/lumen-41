import { QUEUE_NAMES } from "@/lib/queue/types";

import lists from "./log-kinds.json";

/*
 * What of a log row may outlive it. A closed list for every part: text that is
 * written literally in the code, and nothing else. A message built with data in
 * it, a source a client made up or any other metadata never gets through.
 */

const MESSAGES = new Set<string>(lists.messages);
const SOURCES = new Set<string>(lists.sources);
const ERROR_NAMES = new Set<string>(lists.errorNames);
const JOB_NAMES = new Set<string>(lists.jobNames);
const QUEUES = new Set<string>(Object.values(QUEUE_NAMES));
const LEVELS = new Set(["error", "warn", "info", "debug"]);

const OTHER = "other";

const oneOf = (list: Set<string>, value: unknown) =>
  typeof value === "string" && list.has(value) ? value : null;

export interface LogParts {
  level: string;
  source: string | null;
  message: string;
  metadata: unknown;
}

export function logKind(row: LogParts) {
  const metadata =
    row.metadata && typeof row.metadata === "object"
      ? (row.metadata as Record<string, unknown>)
      : {};
  const queue = oneOf(QUEUES, metadata.queue);
  const job = oneOf(JOB_NAMES, metadata.jobName);
  const error = oneOf(ERROR_NAMES, metadata.errorName);
  const level = row.level.toLowerCase();
  return {
    level: LEVELS.has(level) ? level : OTHER,
    source: oneOf(SOURCES, row.source) ?? OTHER,
    kind: [
      oneOf(MESSAGES, row.message) ?? OTHER,
      queue ? `queue=${queue}` : null,
      job ? `job=${job}` : null,
      error ? `error=${error}` : null,
    ]
      .filter(Boolean)
      .join(" · "),
  };
}
