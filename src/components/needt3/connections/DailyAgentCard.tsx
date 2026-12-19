"use client";

import { useState } from "react";

import type { DailyAgentPlatform } from "@/services/daily-agent/prompt";
import { FiCopy, FiPause, FiPlay } from "react-icons/fi";

import { formatTimeAgo } from "@/lib/date-utils";
import { notify } from "@/lib/notifications";

import { GlassCard } from "../scenes";
import { type DailyAgentState, useDailyAgent } from "./useDailyAgent";

export const HEALTH_LABEL: Record<DailyAgentState["health"]["status"], string> =
  {
    green: "Ran on time",
    yellow: "Missed a run",
    red: "Not running",
    waiting: "Waiting for first run",
    off: "Off",
  };

const CHANGE_LABEL: Record<string, string> = {
  moved: "Moved",
  dated: "Dated",
  done: "Done",
  subtask: "First step",
  created: "Created",
  updated: "Updated",
};

const PLATFORMS: [DailyAgentPlatform, string][] = [
  ["claude", "Claude"],
  ["chatgpt", "ChatGPT"],
  ["gemini", "Gemini"],
  ["other", "Other"],
];

function pad(n: number) {
  return String(n).padStart(2, "0");
}

export async function copyPrompt(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    notify.success("Prompt copied");
  } catch {
    notify.error("Could not copy");
  }
}

/** Status line under the name: health mark, then when it last ran. */
function HealthLine({ s }: { s: DailyAgentState }) {
  const status = s.setUp ? s.health.status : "off";
  const last = s.health.lastRunAt
    ? `last run ${formatTimeAgo(new Date(s.health.lastRunAt))}`
    : null;
  return (
    <span className="cn-card-row-2">
      <span className="cn-pill da-pill" data-da-health={status}>
        <span className="da-dot" aria-hidden />
        {s.setUp ? HEALTH_LABEL[status] : "Not set up"}
      </span>
      {last ? <span className="cn-c-kind">{last}</span> : null}
    </span>
  );
}

/**
 * Connections → AI: the daily agent (openspec add-schedule-agent). The
 * person's own AI visits Needt every day; this card sets the time, gives the
 * prompt in one click and the steps per AI, and shows whether it ran.
 */
export function DailyAgentCard() {
  const { state: s, hidden, busy, model, setModel, save } = useDailyAgent();
  const [platform, setPlatform] = useState<DailyAgentPlatform>("claude");
  const [time, setTime] = useState<string | null>(null);
  if (hidden || !s) return null;

  const current = s.runTime
    ? `${pad(s.runTime.hour)}:${pad(s.runTime.minute)}`
    : "07:00";
  const value = time ?? current;
  const guide = s.setup.find((g) => g.platform === platform);
  const report = s.lastReport;

  return (
    <GlassCard
      className="cn-c da-card nx-swap"
      pad={18}
      radius={20}
      id="daily-agent"
      data-cn-card="daily-agent"
      data-da-state={s.setUp ? s.health.status : "none"}
    >
      <div className="cn-c-head">
        <span className="cn-card-col">
          <span className="cn-card-row">
            <span className="cn-c-name">Daily agent</span>
          </span>
          <HealthLine s={s} />
        </span>
      </div>
      <p className="cn-c-gives">
        Your own AI visits Needt every day, tidies overdue and stuck tasks,
        keeps memory current and leaves a report here.
      </p>
      {s.setUp && s.health.status !== "green" && s.health.status !== "off" ? (
        <p className="cn-c-hint" data-da-reason="">
          {s.health.reason}
        </p>
      ) : null}

      <div className="da-row">
        <label className="da-label" htmlFor="da-time">
          Runs at
        </label>
        <input
          id="da-time"
          type="time"
          className="nx-input da-time"
          value={value}
          onChange={(e) => setTime(e.target.value)}
        />
        <button
          type="button"
          className="nx-btn nx-btn-secondary nx-btn-sm"
          data-da-save=""
          disabled={
            busy || !value || (s.setUp && s.active && value === current)
          }
          onClick={async () => {
            if (await save({ action: "setup", time: value })) setTime(null);
          }}
        >
          {s.setUp ? (
            s.active ? (
              "Save"
            ) : (
              <>
                <FiPlay size={13} aria-hidden />
                Resume
              </>
            )
          ) : (
            "Set up"
          )}
        </button>
        {s.setUp && s.active ? (
          <button
            type="button"
            className="nx-btn nx-btn-secondary nx-btn-sm"
            data-da-pause=""
            disabled={busy}
            onClick={() => void save({ action: "pause" })}
          >
            <FiPause size={13} aria-hidden />
            Pause
          </button>
        ) : null}
      </div>

      <div className="da-row">
        <div className="cn-seg" role="group" aria-label="Your AI">
          {PLATFORMS.map(([id, label]) => (
            <button
              key={id}
              type="button"
              aria-pressed={platform === id}
              onClick={() => setPlatform(id)}
            >
              {label}
            </button>
          ))}
        </div>
        {platform === "claude" ? (
          <div className="cn-seg" role="group" aria-label="Model">
            {(["sonnet", "opus"] as const).map((id) => (
              <button
                key={id}
                type="button"
                aria-pressed={model === id}
                onClick={() => setModel(id)}
              >
                {id === "sonnet" ? "Sonnet" : "Opus"}
              </button>
            ))}
          </div>
        ) : null}
      </div>

      {guide ? (
        <ol className="cn-steps da-steps" data-da-steps={platform}>
          {guide.steps.map((step, i) => (
            <li key={i} className="cn-step">
              <span className="cn-step-n">{i + 1}</span>
              <span className="cn-step-t">{step}</span>
            </li>
          ))}
        </ol>
      ) : null}
      {guide && !guide.mcpInScheduledRuns ? (
        <p className="cn-c-hint" data-da-unverified="">
          Not confirmed: {guide.label} may not reach Needt in scheduled runs.
        </p>
      ) : null}

      {report ? (
        <div className="da-report" data-da-report="">
          <span className="cn-c-kind">
            Last report · {formatTimeAgo(new Date(report.at))}
            {s.agent ? ` · ${s.agent.name}` : ""}
          </span>
          <p className="da-report-text">{report.summary}</p>
          {report.changes?.length ? (
            <ul className="da-changes" data-da-changes="">
              {report.changes.map((c) => (
                <li key={`${c.taskId}-${c.action}`}>
                  <span className="cn-c-kind">
                    {CHANGE_LABEL[c.action] ?? "Updated"}
                  </span>
                  <a href={`/tasks?task=${encodeURIComponent(c.taskId)}`}>
                    {c.title}
                  </a>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      <div className="cn-c-foot">
        <span className="cn-card-col-2">
          {s.promptOutdated ? (
            <span className="cn-card-text-3" data-da-outdated="">
              Your AI uses an older prompt; copy it again
            </span>
          ) : null}
        </span>
        <button
          type="button"
          className="nx-btn nx-btn-secondary nx-btn-sm cn-card-btn-2"
          data-da-copy=""
          onClick={() => void copyPrompt(s.prompt)}
        >
          <FiCopy size={13} aria-hidden />
          Copy prompt
        </button>
      </div>
    </GlassCard>
  );
}
