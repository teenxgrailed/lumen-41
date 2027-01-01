"use client";

import { useState } from "react";

import { FiAlertCircle } from "react-icons/fi";

import { feedSubtitle } from "@/lib/needt3/calendars";
import {
  defaultTaskBlockTarget,
  taskBlockTargets,
  useCalendarSources,
  useSetCalendarEnabled,
  useSetTaskBlocks,
  useTaskBlocks,
} from "@/lib/needt3/hooks/calendar-sources";
import type { ApiFeed } from "@/lib/needt3/hooks/events";

import { SSelect, V3Switch } from "../settings/kit";
import { strings } from "./strings";

/**
 * One connected calendar account: its calendars, each with a switch, and for
 * Google whether Needt writes scheduled tasks back into a calendar.
 *
 * One body for the desktop sheet and the phone's account sheet, for Google,
 * Outlook and Apple / iCloud alike.
 */
export function CalendarSources({
  accountId,
  google,
}: {
  accountId: string;
  google: boolean;
}) {
  const sources = useCalendarSources();
  const setEnabled = useSetCalendarEnabled();
  const mine = (sources.data ?? []).filter((f) => f.account?.id === accountId);

  return (
    <div className="cn-caldav cn-cals" data-cn-calendars="">
      <span className="cn-meta">{strings.calendarsLead}</span>
      {sources.isPending ? (
        <span className="cn-meta" role="status">
          {strings.calendarsLoading}
        </span>
      ) : sources.isError ? (
        <>
          <span className="cn-caldav-note is-bad" role="alert">
            <FiAlertCircle size={14} aria-hidden />
            {strings.calendarsFailed}
          </span>
          <div className="cn-caldav-foot">
            <span className="cn-caldav-foot-gap" />
            <button
              type="button"
              className="nx-btn nx-btn-text"
              onClick={() => void sources.refetch()}
            >
              {strings.calendarsRetry}
            </button>
          </div>
        </>
      ) : !mine.length ? (
        <span className="cn-meta" data-cn-calendars-empty="">
          {strings.calendarsNone}
        </span>
      ) : (
        <ul className="cn-cal-list">
          {mine.map((feed) => (
            <li key={feed.id} className="cn-cal-row" data-cn-calendar={feed.id}>
              <span
                className="cn-cal-dot"
                style={feed.color ? { background: feed.color } : undefined}
                aria-hidden
              />
              <span className="cn-cal-name">{feed.name}</span>
              <V3Switch
                label={strings.calendarShow(feed.name)}
                checked={feed.enabled !== false}
                onChange={(on) => void setEnabled(feed.id, on)}
              />
            </li>
          ))}
        </ul>
      )}
      {google && sources.data ? (
        <TaskBlocksRow accountId={accountId} feeds={sources.data} />
      ) : null}
    </div>
  );
}

/**
 * "Show tasks in Google Calendar". Turning it off takes Needt's blocks out of
 * Google, so the row asks first, where the switch is.
 */
function TaskBlocksRow({
  accountId,
  feeds,
}: {
  accountId: string;
  feeds: ApiFeed[];
}) {
  const blocks = useTaskBlocks();
  const set = useSetTaskBlocks();
  const [asking, setAsking] = useState(false);

  const targets = taskBlockTargets(feeds);
  if (!blocks.data || !targets.length) return null;
  const { on, feedId } = blocks.data;

  if (asking)
    return (
      <div className="cn-cal-push" data-cn-push="asking">
        <span className="cn-cal-name" role="alert">
          {strings.pushOffAsk}
        </span>
        <div className="cn-caldav-foot">
          <span className="cn-caldav-foot-gap" />
          <button
            type="button"
            className="nx-btn nx-btn-text"
            autoFocus
            onClick={() => setAsking(false)}
          >
            {strings.pushKeep}
          </button>
          <button
            type="button"
            className="nx-btn nx-btn-danger"
            data-cn-push-off=""
            onClick={() => {
              setAsking(false);
              void set({ on: false, feedId });
            }}
          >
            {strings.pushRemove}
          </button>
        </div>
      </div>
    );

  return (
    <div className="cn-cal-push" data-cn-push={on ? "on" : "off"}>
      <div className="cn-cal-row">
        <span className="cn-cal-name">{strings.pushLabel}</span>
        <V3Switch
          label={strings.pushLabel}
          checked={on}
          onChange={(next) => {
            if (!next) return setAsking(true);
            const target = defaultTaskBlockTarget(feeds, accountId, feedId);
            if (target) void set({ on: true, feedId: target.id });
          }}
        />
      </div>
      <span className="cn-meta" data-cn-push-note="">
        {strings.pushNote}
      </span>
      {on && targets.length > 1 ? (
        <SSelect
          value={feedId ?? ""}
          options={targets.map(
            (f) => [f.id, `${f.name} · ${feedSubtitle(f)}`] as const
          )}
          onChange={(id) => void set({ on: true, feedId: id })}
          width="100%"
          label={strings.pushTargetLabel}
        />
      ) : null}
    </div>
  );
}
