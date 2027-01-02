"use client";

import { FiAlertCircle } from "react-icons/fi";

import {
  useCalendarSources,
  useSetCalendarEnabled,
} from "@/lib/needt3/hooks/calendar-sources";

import { V3Switch } from "../settings/kit";
import { strings } from "./strings";

/**
 * One connected calendar account: its calendars, each with a switch.
 *
 * One body for the desktop sheet and the phone's account sheet, for Google,
 * Outlook and Apple / iCloud alike.
 */
export function CalendarSources({ accountId }: { accountId: string }) {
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
    </div>
  );
}
