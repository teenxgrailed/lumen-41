"use client";

import { type ReactNode, useState } from "react";

import Link from "next/link";

import { DAILY_AGENT_DEFAULT_TIMES } from "@/services/daily-agent/prompt";
import {
  FiArrowRight,
  FiCheck,
  FiClock,
  FiCopy,
  FiPause,
  FiPlay,
  FiZap,
} from "react-icons/fi";

import { newDate } from "@/lib/date-utils";

import { copyPrompt } from "../connections/DailyAgentCard";
import {
  type DailyAgentAction,
  type DailyAgentChange,
  type DailyAgentProject,
  type DailyAgentQuestion,
  type DailyAgentState,
  type DailyAgentToConfirm,
  useDailyAgent,
} from "../connections/useDailyAgent";
import { Button, type ButtonProps, Chip, Switch, cx } from "../ds";
import { AgentIcon } from "./AgentIcon";
import {
  type ButtonKey,
  CHANGE_TAG,
  answerLabel,
  cardButtons,
  changeCell,
  healthLabel,
  healthTone,
  nextRunLabel,
  nextStep,
  reportCounts,
  runLine,
  runStatus,
  seenLabel,
  summaryLines,
  timesInputs,
  timesProblem,
  timesRow,
  timesSentence,
  whenLabel,
} from "./daily-agent-view";

type Post = (body: DailyAgentAction, done?: string) => Promise<boolean>;

/**
 * A ds Button. The lead one is ink: on the night ground that is the light ink
 * (`dap-ink`), because the night does not carry the raised ink tokens.
 */
function Btn({
  tone = "secondary",
  className,
  ...rest
}: Omit<ButtonProps, "variant"> & {
  tone?: "primary" | "secondary" | "text";
} & Record<`data-${string}`, string | undefined>) {
  return (
    <Button
      variant={tone === "text" ? "text" : "secondary"}
      className={cx(tone === "primary" && "dap-ink", className)}
      {...rest}
    />
  );
}

function Project({
  project,
}: {
  project: DailyAgentProject | null | undefined;
}) {
  return project ? <span className="dap-pj">{project.name}</span> : null;
}

function Dot({ tone, hollow }: { tone: string; hollow?: boolean }) {
  return (
    <span
      className={`dap-dot${hollow ? " is-hollow" : ""}`}
      data-tone={tone}
      aria-hidden="true"
    />
  );
}

/** Visits: the times in a row, and the editor under it when Change is open. */
function VisitsRow({
  s,
  busy,
  post,
}: {
  s: DailyAgentState;
  busy: boolean;
  post: Post;
}) {
  const [draft, setDraft] = useState<string[] | null>(null);
  const problem = draft ? timesProblem(draft) : null;
  return (
    <>
      <div className="dap-row" data-dap-visits="">
        <span className="dap-lb">Visits</span>
        <span className="dap-vl">
          <span className="dap-tx dap-num">{timesRow(s.runTimes)}</span>
          {draft ? null : (
            <Btn
              tone="text"
              className="dap-edge"
              onClick={() => setDraft(timesInputs(s.runTimes))}
              data-dap-visits-change=""
            >
              Change
            </Btn>
          )}
        </span>
      </div>
      {draft ? (
        <div className="dap-edit" data-dap-visits-edit="">
          <div className="dap-edit-times">
            {draft.map((t, i) => (
              <input
                key={i}
                type="time"
                className="dap-time"
                aria-label={`Visit ${i + 1}`}
                value={t}
                onChange={(e) =>
                  setDraft(draft.map((x, j) => (j === i ? e.target.value : x)))
                }
              />
            ))}
          </div>
          {problem ? <p className="dap-edit-problem">{problem}</p> : null}
          <div className="dap-edit-acts">
            <Btn
              tone="secondary"
              disabled={busy || problem !== null}
              onClick={async () => {
                if (
                  await post({ action: "setup", times: draft }, "Visits saved")
                )
                  setDraft(null);
              }}
              data-dap-visits-save=""
            >
              Save
            </Btn>
            <Btn tone="text" onClick={() => setDraft(null)}>
              Cancel
            </Btn>
          </div>
        </div>
      ) : null}
    </>
  );
}

/**
 * Whether the person's AI runs the current prompt. Version numbers are for the
 * API; here it is "up to date" or not, and nothing before the first report.
 */
function PromptRow({ s }: { s: DailyAgentState }) {
  const reported = s.lastReport?.data.promptVersion;
  const upToDate = typeof reported === "string" && reported === s.promptVersion;
  if (!s.promptOutdated && !upToDate) return null;
  return (
    <div className="dap-row" data-dap-prompt="">
      <span className="dap-lb">Prompt</span>
      <span className="dap-vl">
        {s.promptOutdated ? (
          <span className="dap-tx dap-flag" data-dap-outdated="">
            <Dot tone="yellow" />
            Outdated
          </span>
        ) : (
          <span className="dap-tx dap-flag">
            <FiCheck size={12} aria-hidden />
            Up to date
          </span>
        )}
      </span>
    </div>
  );
}

function StatusCard({
  s,
  busy,
  post,
  hint,
  onRunNow,
}: {
  s: DailyAgentState;
  busy: boolean;
  post: Post;
  hint: boolean;
  onRunNow: () => void;
}) {
  const now = newDate();
  const tone = healthTone(s);
  const { show, primary } = cardButtons(s);
  const last = s.health.lastRunAt
    ? whenLabel(s.health.lastRunAt, now)
    : "No run yet";
  const changed =
    s.health.lastRunAt && s.lastReport ? s.lastReport.changes.length : null;
  const next = s.nextRunAt
    ? nextRunLabel(s.nextRunAt, now)
    : s.active
      ? "Not scheduled"
      : "Paused";
  const todo = nextStep(s, s.agent?.name);
  const buttons: Record<ButtonKey, ReactNode> = {
    run: (
      <Btn
        key="run"
        tone={primary === "run" ? "primary" : "secondary"}
        icon={<FiZap size={14} aria-hidden />}
        disabled={busy}
        onClick={onRunNow}
        data-dap-run=""
      >
        Run now
      </Btn>
    ),
    resume: (
      <Btn
        key="resume"
        tone="primary"
        icon={<FiPlay size={14} aria-hidden />}
        disabled={busy}
        onClick={() => void post({ action: "resume" }, "Daily agent resumed")}
        data-dap-resume=""
      >
        Resume
      </Btn>
    ),
    copy: (
      <Btn
        key="copy"
        tone={primary === "copy" ? "primary" : "secondary"}
        icon={<FiCopy size={14} aria-hidden />}
        onClick={() => void copyPrompt(s.prompt)}
        data-dap-copy=""
      >
        Copy prompt
      </Btn>
    ),
    pause: (
      <span key="pause" className="dap-push">
        <Btn
          tone="text"
          icon={<FiPause size={14} aria-hidden />}
          disabled={busy}
          onClick={() => void post({ action: "pause" }, "Daily agent paused")}
          data-dap-pause=""
        >
          Pause
        </Btn>
      </span>
    ),
  };
  return (
    <section className="ag-glass dap-card" data-dap-status={tone}>
      <div className="dap-hl">
        <Dot tone={tone} hollow={tone === "idle"} />
        <div>
          <div className="dap-hl-t" data-dap-health="">
            {healthLabel(s)}
          </div>
          <div className="dap-hl-r">{s.health.reason}</div>
          {todo ? (
            <div className="dap-hl-n" data-dap-next="">
              {todo}
            </div>
          ) : null}
        </div>
      </div>
      <div className="dap-rule" />
      <div className="dap-form">
        <div className="dap-row" data-dap-last="">
          <span className="dap-lb">Last run</span>
          <span className="dap-vl">
            <span className="dap-tx dap-num">{last}</span>
            {changed !== null ? (
              <span className="dap-me">{changed} changed</span>
            ) : null}
          </span>
        </div>
        <div className={`dap-row${s.active ? "" : " is-dim"}`}>
          <span className="dap-lb">Next run</span>
          <span className="dap-vl">
            <span className="dap-tx dap-num">{next}</span>
          </span>
        </div>
        <VisitsRow s={s} busy={busy} post={post} />
        <div className="dap-row">
          <span className="dap-lb">Agent</span>
          <span className="dap-vl">
            {s.agent ? (
              <>
                <AgentIcon name={s.agent.name} size={16} />
                <span className="dap-tx">{s.agent.name}</span>
                {s.agent.lastSeenAt ? (
                  <span className="dap-me">
                    {seenLabel(s.agent.lastSeenAt, now)}
                  </span>
                ) : null}
              </>
            ) : (
              <span className="dap-tx">Not seen yet</span>
            )}
          </span>
        </div>
        <PromptRow s={s} />
        {s.promptOutdated ? (
          <p className="dap-note">
            There is a newer prompt. Copy it and replace the old text in{" "}
            {s.agent ? `${s.agent.name}’s` : "your AI’s"} scheduled task.
          </p>
        ) : null}
      </div>
      <div className="dap-rule" />
      <div className="dap-acts" data-dap-actions="">
        {show.map((k) => buttons[k])}
      </div>
      {hint ? (
        <p className="dap-hint" role="status" data-dap-run-hint="">
          Now run the scheduled task in {s.agent?.name ?? "your AI"}.
        </p>
      ) : null}
    </section>
  );
}

function ChangeRow({ change }: { change: DailyAgentChange }) {
  const cell = changeCell(change);
  return (
    <div className="dap-ch" data-dap-change={change.action}>
      <span className="dap-tag">{CHANGE_TAG[change.action] ?? "Updated"}</span>
      <span className="dap-ch-t">
        <a href={`/tasks?task=${encodeURIComponent(change.taskId)}`}>
          {change.title}
        </a>
        <Project project={change.project} />
      </span>
      {cell ? (
        <span className="dap-mv dap-num" data-tag={CHANGE_TAG[change.action]}>
          {cell.kind === "move" ? (
            <>
              <span className="dap-from">{cell.from}</span>
              <FiArrowRight size={12} aria-hidden />
              {cell.to}
            </>
          ) : (
            cell.to
          )}
        </span>
      ) : null}
    </div>
  );
}

function QuestionRow({
  q,
  itemId,
  busy,
  post,
}: {
  q: DailyAgentQuestion;
  itemId: string;
  busy: boolean;
  post: Post;
}) {
  return (
    <div
      className={`dap-q${q.answered ? " is-done" : ""}`}
      data-dap-question=""
    >
      <p className="dap-q-t">{q.text}</p>
      <Project project={q.project} />
      {q.answered ? (
        <div className="dap-q-ans">
          <FiCheck size={14} aria-hidden />
          You answered: {answerLabel(q.answered)}
        </div>
      ) : q.options.length ? (
        <div className="dap-q-a">
          {q.options.map((option) => (
            <Chip
              key={option}
              size="md"
              disabled={busy}
              onClick={() =>
                void post({
                  action: "answer",
                  itemId,
                  question: q.text,
                  answer: option,
                })
              }
            >
              {option}
            </Chip>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function ConfirmRow({
  t,
  itemId,
  busy,
  post,
}: {
  t: DailyAgentToConfirm;
  itemId: string;
  busy: boolean;
  post: Post;
}) {
  const settled = t.done || t.answered === "done";
  return (
    <div
      className={`dap-q${settled || t.answered ? " is-done" : ""}`}
      data-dap-confirm=""
    >
      <p className="dap-q-t">{t.title}</p>
      <Project project={t.project} />
      {t.why ? <p className="dap-q-why">{t.why}</p> : null}
      {settled ? (
        <div className="dap-q-ans">
          <FiCheck size={14} aria-hidden />
          Done
        </div>
      ) : t.answered ? (
        <div className="dap-q-ans">
          <FiCheck size={14} aria-hidden />
          You answered: {answerLabel(t.answered)}
        </div>
      ) : (
        <div className="dap-q-a">
          <Chip
            size="md"
            icon={<FiCheck aria-hidden />}
            disabled={busy}
            onClick={() =>
              void post(
                {
                  action: "answer",
                  itemId,
                  taskId: t.taskId,
                  answer: "done",
                },
                "Task done"
              )
            }
          >
            Done
          </Chip>
          <Chip
            size="md"
            disabled={busy}
            onClick={() =>
              void post({
                action: "answer",
                itemId,
                taskId: t.taskId,
                answer: "not_yet",
              })
            }
          >
            Not yet
          </Chip>
        </div>
      )}
    </div>
  );
}

function ReportCard({
  s,
  busy,
  post,
}: {
  s: DailyAgentState;
  busy: boolean;
  post: Post;
}) {
  const r = s.lastReport;
  if (!r) return null;
  const lines = summaryLines(r.summary);
  const counts = reportCounts(r.data);
  const questions = r.questions ?? [];
  const confirm = r.toConfirm ?? [];
  return (
    <section className="ag-glass dap-card" data-dap-report="">
      <div className="dap-card-h">
        <h3 className="dap-card-t">
          {s.health.status === "red" ? "Last report" : "Latest report"}
        </h3>
        <span className="dap-card-m dap-num">
          {whenLabel(r.at, newDate())}
          {s.agent ? ` · ${s.agent.name}` : ""}
        </span>
      </div>
      {lines.length ? (
        <div className="dap-sum">
          {lines.map((l, i) => (
            <p key={i}>{l}</p>
          ))}
        </div>
      ) : null}
      {counts.length ? (
        <div className="dap-cnt dap-num">
          {counts.map((c) => (
            <span key={c.label}>
              <b>{c.n}</b>
              {c.label}
            </span>
          ))}
        </div>
      ) : null}
      {r.changes.length ? (
        <>
          <h4 className="dap-sec">Changes</h4>
          <div className="dap-chg">
            {r.changes.map((c) => (
              <ChangeRow key={`${c.taskId}-${c.action}`} change={c} />
            ))}
          </div>
        </>
      ) : null}
      {questions.length ? (
        <>
          <h4 className="dap-sec">Questions for you</h4>
          <div className="dap-qs">
            {questions.map((q, i) => (
              <QuestionRow
                key={`${i}-${q.text}`}
                q={q}
                itemId={r.itemId}
                busy={busy}
                post={post}
              />
            ))}
          </div>
        </>
      ) : null}
      {confirm.length ? (
        <>
          <h4 className="dap-sec">To confirm</h4>
          <div className="dap-qs">
            {confirm.map((t) => (
              <ConfirmRow
                key={t.taskId}
                t={t}
                itemId={r.itemId}
                busy={busy}
                post={post}
              />
            ))}
          </div>
        </>
      ) : null}
    </section>
  );
}

function History({ s }: { s: DailyAgentState }) {
  const now = newDate();
  const runs = s.runs ?? [];
  return (
    <section className="dap-hist-sec" data-dap-history="">
      <h3 className="ag-h dap-h2">Run history</h3>
      {runs.length ? (
        <div className="dap-hist">
          {runs.map((run) => {
            const st = runStatus(run.status);
            return (
              <div
                className="dap-hr"
                key={run.itemId}
                data-dap-run-row={run.status}
              >
                <span className="dap-when dap-num">
                  {whenLabel(run.openedAt, now)}
                </span>
                <span className="dap-st">
                  <Dot tone={st.tone} hollow={run.status === "open"} />
                  {st.label}
                </span>
                <span className="dap-res">{runLine(run)}</span>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="dap-empty-line">
          No runs yet. The first one shows up here.
        </div>
      )}
    </section>
  );
}

function StartCard({ s }: { s: DailyAgentState }) {
  const guide = s.setup.find((g) => g.platform === "claude") ?? s.setup[0];
  if (!guide) return null;
  return (
    <section className="ag-glass dap-card" data-dap-start="">
      <div className="dap-card-h">
        <h3 className="dap-card-t">Start in {guide.label}</h3>
      </div>
      <ol className="dap-steps">
        {guide.steps.map((step, i) => (
          <li key={i} className="dap-step">
            {step}
          </li>
        ))}
      </ol>
      <Link className="dap-link" href="/connections#ai" data-dap-connect="">
        Open Connections
        <FiArrowRight size={12} aria-hidden />
      </Link>
    </section>
  );
}

const FACTS = [
  "Moves overdue tasks to a realistic day, or marks them done when there is evidence.",
  "Gives undated tasks a date and stuck ones a small first step.",
  "Leaves a report with what changed and what needs you.",
  "Never sends, pays, publishes or deletes. It asks in the report instead.",
];

function EmptyCard({ busy, post }: { busy: boolean; post: Post }) {
  return (
    <section className="ag-glass dap-card" data-dap-empty="">
      <p className="dap-lead">
        It works through an AI app you already use, such as Claude. Press Set
        up, then add one prompt to that app as a scheduled task.
      </p>
      <div className="dap-times dap-num">
        {DAILY_AGENT_DEFAULT_TIMES.map((t) => (
          <span key={t}>
            <FiClock size={14} aria-hidden />
            {t}
          </span>
        ))}
      </div>
      <div className="dap-rule" />
      <ul className="dap-facts">
        {FACTS.map((f) => (
          <li key={f}>{f}</li>
        ))}
      </ul>
      <div className="dap-rule" />
      <div className="dap-acts">
        <Btn
          tone="primary"
          disabled={busy}
          onClick={() =>
            void post(
              { action: "setup", times: [...DAILY_AGENT_DEFAULT_TIMES] },
              "Daily agent set"
            )
          }
          data-dap-setup=""
        >
          Set up
        </Btn>
      </div>
    </section>
  );
}

/**
 * Agents → Agents, on top (flag `daily_agent_screen`): the daily agent's
 * health, the latest report with the questions it left, and the run history.
 * Everything comes from GET /api/daily-agent; a field the API does not send
 * is not drawn. Answers and the buttons POST to the same route.
 */
export function DailyAgentPanel() {
  const { state: s, hidden, failed, busy, post, reload } = useDailyAgent();
  const [ranNow, setRanNow] = useState(false);
  if (hidden) return null;
  // The first load failed (offline, a server error): say so and offer Retry,
  // instead of leaving the top of Agents empty. Loading draws nothing.
  if (!s && failed) {
    return (
      <section
        className="dap dark"
        data-ag-daily-agent=""
        data-dap-state="error"
      >
        <div className="ag-sec-head">
          <span className="ag-sec-titles">
            <h2 className="ag-h">Daily agent</h2>
            <p className="ag-hint" data-dap-error="">
              Could not load the daily agent.
            </p>
          </span>
          <Btn tone="text" onClick={() => void reload()} data-dap-retry="">
            Retry
          </Btn>
        </div>
      </section>
    );
  }
  if (!s || !s.enabled) return null;

  const on = s.setUp && s.active;
  const waiting = s.setUp && s.health.status === "waiting";
  const sub = s.setUp
    ? `Your own AI visits Needt at ${timesSentence(s.runTimes)}, tidies tasks and leaves a report here.`
    : "Your own AI visits Needt a few times a day, tidies tasks and leaves a report here.";

  return (
    <section
      // The Agents night is dark in the light app theme too; `dark` gives the
      // ds buttons, chips and switch inside the panel the dark tokens.
      className="dap dark"
      data-ag-daily-agent=""
      data-dap-state={s.setUp ? s.health.status : "empty"}
    >
      <div className="ag-sec-head">
        <span className="ag-sec-titles">
          <h2 className="ag-h">Daily agent</h2>
          <p className="ag-hint">{sub}</p>
        </span>
        {s.setUp ? (
          <span className="dap-tog">
            <span className="dap-tog-l">{on ? "On" : "Off"}</span>
            <Switch
              checked={on}
              disabled={busy}
              aria-label="Daily agent"
              onChange={(next) =>
                void post(
                  { action: next ? "resume" : "pause" },
                  next ? "Daily agent resumed" : "Daily agent paused"
                )
              }
              data-dap-switch=""
            />
          </span>
        ) : null}
      </div>
      {s.setUp ? (
        <>
          <StatusCard
            s={s}
            busy={busy}
            post={post}
            hint={ranNow && on}
            onRunNow={async () => {
              if (await post({ action: "run_now" })) setRanNow(true);
            }}
          />
          {waiting ? (
            <StartCard s={s} />
          ) : (
            <ReportCard s={s} busy={busy} post={post} />
          )}
          <History s={s} />
        </>
      ) : (
        <EmptyCard busy={busy} post={post} />
      )}
    </section>
  );
}
