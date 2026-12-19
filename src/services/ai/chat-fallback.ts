import type { AIChatToolCall } from "./types";

const QUESTION_LEAD =
  /^\s*(what|what's|whats|when|which|how|show|list|tell me|do i|am i|is|are|any)\b/i;
const POLITE_LEAD = /^\s*(please\s+)?(can|could|would|will)\s+you\b/i;
/** A clear order to change the plan: only these may run the mutating auto_schedule. */
const MUTATING_SCHEDULE = [
  /\b(re-?schedule|re-?plan)\b/i,
  /\bschedule\s+(my|the|all|these|those|today|tomorrow|this|it|them|everything)\b/i,
  /^\s*(please\s+)?schedule\b/i,
];
const WHATS_NEXT =
  /\b(what(?:'s|s| is)? next|what next|what should i (?:work on|do)(?: next)?)\b/i;

/**
 * Used only when the provider cannot pick a tool. It must never change the
 * plan from a question: "what's my schedule?" reads, "reschedule my day" acts.
 */
export function fallbackToolFromMessage(
  message: string
): AIChatToolCall | null {
  const createMatch = message.match(
    /create (?:a )?task(?: called| named)? (.+)/i
  );
  if (createMatch?.[1]) {
    return {
      name: "create_task",
      arguments: {
        title: createMatch[1].replace(/[.!?]$/, "").slice(0, 160),
        autoSchedule: true,
      },
    };
  }

  const isQuestion =
    QUESTION_LEAD.test(message) ||
    (message.trim().endsWith("?") && !POLITE_LEAD.test(message));

  if (
    !isQuestion &&
    MUTATING_SCHEDULE.some((pattern) => pattern.test(message))
  ) {
    return { name: "auto_schedule", arguments: { reason: message } };
  }

  if (WHATS_NEXT.test(message) || /\b(?:re-?)?schedule[ds]?\b/i.test(message)) {
    return { name: "query_schedule", arguments: { limit: 5 } };
  }

  return null;
}
