"use client";

import Link from "next/link";

import { LuFileText } from "react-icons/lu";

/**
 * The top of a project's roadmap: one "Where we are" line from the plan
 * board (the newest handoff's next step, else its newest log line) and a link
 * to the board page. Nothing at all when the project has no board.
 */
export function WhereWeAre({
  text,
  planPageId,
}: {
  text: string | null;
  planPageId: string | null;
}) {
  if (!planPageId) return null;
  return (
    <div className="rt-where" data-rt-where="">
      {text ? (
        <p className="rt-where-line">
          <span className="rt-where-label">Where we are</span>
          <span className="rt-where-text" data-rt-where-text="">
            {text}
          </span>
        </p>
      ) : null}
      <Link
        href={`/pages/${encodeURIComponent(planPageId)}`}
        className="nx-btn nx-btn-text nx-btn-sm"
        data-rt-board=""
      >
        <LuFileText size={13} aria-hidden />
        Plan board
      </Link>
    </div>
  );
}
