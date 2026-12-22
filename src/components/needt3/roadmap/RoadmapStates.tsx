"use client";

import { StError } from "../states/StScreen";

/**
 * What the Roadmap shows while it reads and when the read fails: bars where
 * the stages will be, and the one error line with Retry. Never a blank screen.
 */
export function RoadmapSkeleton({ lanes = false }: { lanes?: boolean }) {
  const rows = lanes ? 5 : 3;
  return (
    <div
      className="rt rt-skel"
      data-rt-skeleton=""
      role="status"
      aria-busy="true"
      aria-label="Loading the roadmap"
    >
      <ul className={lanes ? "rt-lanes" : "rt-line"} aria-hidden="true">
        {Array.from({ length: rows }, (_, i) =>
          lanes ? (
            <li key={i} className="rt-skel-lane">
              <span className="st-sk rt-skel-bar" style={{ width: "34%" }} />
              <span className="st-sk rt-skel-bar" style={{ width: "22%" }} />
            </li>
          ) : (
            <li
              key={i}
              className="rt-stage rt-skel-stage"
              data-rt-side={i % 2 === 0 ? "left" : "right"}
            >
              <span className="rt-node" />
              <div className="rt-card">
                <span className="st-sk rt-skel-num" />
                <span className="st-sk rt-skel-folder" />
                <span className="st-sk rt-skel-bar" style={{ width: "62%" }} />
              </div>
            </li>
          )
        )}
      </ul>
    </div>
  );
}

export function RoadmapError({ onRetry }: { onRetry: () => unknown }) {
  return (
    <div className="rt rt-state-box" data-rt-error="">
      <StError text="Could not load the roadmap." onRetry={onRetry} />
    </div>
  );
}
