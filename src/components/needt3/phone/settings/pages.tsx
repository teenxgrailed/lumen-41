"use client";

import { useRef, useState } from "react";

import { LuCheck, LuDownload, LuPause, LuPlay } from "react-icons/lu";

import { SHOW_AGENT_HUB_TASKS_DESC } from "@/lib/agent-hub-task";
import { currentBuildLabel } from "@/lib/build-info";
import { type CityPlace, parseCityPlace } from "@/lib/needt3/city";
import { SOUND_GROUPS } from "@/lib/needt3/focus";
import { checkinTimeOptions } from "@/lib/needt3/habit-presence";
import { openHelp } from "@/lib/needt3/help";
import { useAlerts, useUpdateAlerts } from "@/lib/needt3/hooks/account";
import { sendJson } from "@/lib/needt3/hooks/core";
import { useEveningPushSwitch } from "@/lib/needt3/hooks/habit-evening";
import { useFreshQuitGate } from "@/lib/needt3/hooks/habits-quit";
import { useProjects } from "@/lib/needt3/hooks/projects";
import {
  EASY_START_HELP,
  EASY_START_MODES,
  IDEA_CARDS_HELP,
  useEasyStart,
  useFeedbackPromptsSwitch,
  useIdeaCardsSwitch,
  useSetPref,
  useSetPrefs,
  useSettings,
} from "@/lib/needt3/hooks/settings";
import { useWhatsNewUnseen } from "@/lib/needt3/hooks/whats-new";
import { notify } from "@/lib/notifications";
import { useStoreDistribution } from "@/lib/use-store-distribution";

import { FcVolume, SoundGlyph } from "../../focus/FcSoundPicker";
import { soundGroups, soundNames, soundNotes } from "../../focus/strings";
import { CityField } from "../../settings/CityField";
import { useMark } from "../../settings/SettingsContext";
import { type PrefKey, minutes, readPref } from "../../settings/derive";
import { MUSIC_COPY } from "../../settings/music-copy";
import { useMusicControl } from "../../settings/useMusicControl";
import { KEY_GROUPS, SHELL_SHORTCUTS } from "../../shell/keys";
import { PkButton } from "../kit";
import { PhoneBlockingGroup } from "./BlockingGroup";
import { PhoneArchivedProjects } from "./LostGroups";
import { PhoneMemoriesGroup } from "./MemoriesGroup";
import { PhonePushGroup } from "./PushGroup";
import { PhoneWhatsNewGroup } from "./WhatsNewGroup";
import { LINK_OPTIONS, SOUND_OPTIONS } from "./model";
import { PsGroup, PsPick, PsRow, PsSwitch, usePs } from "./parts";

const noop = () => undefined;

/* Each page below is the desktop section of the same name, drawn for the
   phone; the keys and defaults come from the same helpers and every write is
   `useSetPref`, which merges into the loaded prefs map only and refuses
   (resolves null) before it has loaded. */

/** A switch or a picker bound to one `UserSettings.prefs` key. */
function usePrefs() {
  const settings = useSettings();
  const setPref = useSetPref();
  const setPrefs = useSetPrefs();
  const mark = useMark();
  const prefs = settings.data?.prefs;
  return {
    get: <K extends PrefKey>(key: K) => readPref(prefs, key),
    set: (key: PrefKey, value: unknown) =>
      void setPref(key, value)
        .then((saved) => saved && mark())
        .catch(noop),
    place: parseCityPlace(prefs?.cityPlace),
    /** The picked city: its name and its place land in one write. */
    setCity: (place: CityPlace | null) =>
      void setPrefs({ city: place ? place.name : "", cityPlace: place })
        .then((saved) => saved && mark())
        .catch(noop),
    /** Controls stay off until the stored prefs are known. */
    off: !settings.data,
  };
}

export function GeneralPage() {
  const p = usePrefs();
  return (
    <>
      <PsGroup title="Links">
        <PsPick
          title="Open document links in"
          desc="Whether needt.app links open in the browser or the app."
          value={p.get("links")}
          options={LINK_OPTIONS}
          disabled={p.off}
          onChange={(v) => p.set("links", v)}
        />
      </PsGroup>
      <PsGroup
        title="Weather"
        hint="Shows the weather on Home. Only what you type here is sent, never your location."
      >
        <PsRow
          title="City"
          control={
            <CityField
              city={p.get("city")}
              place={p.place}
              disabled={p.off}
              onPick={p.setCity}
              width={170}
            />
          }
        />
      </PsGroup>
      <PsGroup title="Offline">
        <PsRow
          title="Offline mode"
          desc="View and edit documents and tasks while offline. Changes sync when you are back."
          control={
            <PsSwitch
              label="Offline mode"
              on={p.get("offline")}
              disabled={p.off}
              onChange={(v) => p.set("offline", v)}
            />
          }
        />
      </PsGroup>
    </>
  );
}

export function TasksPage() {
  const p = usePrefs();
  const easy = useEasyStart();
  const ideas = useIdeaCardsSwitch();
  const mark = useMark();
  const projects = useProjects();
  const list = (projects.data ?? []).filter((x) => !x.archived);
  return (
    <>
      <PsGroup title="New tasks">
        <PsPick
          title="Default estimate"
          value={p.get("est")}
          options={minutes([15, 30, 45, 60, 90])}
          disabled={p.off}
          onChange={(v) => p.set("est", v)}
        />
        <PsPick
          title="Default project"
          value={p.get("project")}
          options={[
            ["none", "No project"],
            ...list.map((x) => [x.id, x.name] as const),
          ]}
          disabled={p.off}
          onChange={(v) => p.set("project", v)}
        />
        <PsPick
          title="Always easy start"
          desc={EASY_START_HELP}
          value={easy.mode}
          options={EASY_START_MODES}
          disabled={!easy.loaded}
          onChange={(v) =>
            void easy
              .setMode(v as (typeof EASY_START_MODES)[number][0])
              .then(mark, noop)
          }
        />
        <PsPick
          title="Keep out of easy start"
          desc="Tasks in a project you pick here are never changed. Pick it again to bring it back."
          value="none"
          options={[
            [
              "none",
              easy.excluded.length
                ? `${easy.excluded.length} selected`
                : "None",
            ],
            ...list.map(
              (x) =>
                [
                  x.id,
                  x.name,
                  easy.excluded.includes(x.id) ? "Kept out" : undefined,
                ] as const
            ),
          ]}
          disabled={!easy.loaded || list.length === 0 || easy.mode === "off"}
          onChange={(id) => {
            if (id !== "none") void easy.toggleExcluded(id).then(mark, noop);
          }}
        />
        <PsRow
          title="Idea cards"
          desc={IDEA_CARDS_HELP}
          control={
            <PsSwitch
              label="Idea cards"
              on={ideas.on}
              disabled={ideas.disabled}
              onChange={(v) =>
                void ideas.set(v).then((saved) => saved && mark())
              }
            />
          }
        />
      </PsGroup>
      <PsGroup title="Display">
        <PsRow
          title="Show subtasks"
          desc="Subtasks show as rows under their task, not folded away."
          control={
            <PsSwitch
              label="Show subtasks"
              on={p.get("parts")}
              disabled={p.off}
              onChange={(v) => p.set("parts", v)}
            />
          }
        />
        <PsRow
          title="Task value"
          desc="Shows what a group of tasks earns you once all of them are done."
          control={
            <PsSwitch
              label="Task value"
              on={p.get("money")}
              disabled={p.off}
              onChange={(v) => p.set("money", v)}
            />
          }
        />
        <PsRow
          title="Show Agent Hub tasks and questions"
          desc={SHOW_AGENT_HUB_TASKS_DESC}
          control={
            <PsSwitch
              label="Show Agent Hub tasks and questions"
              on={p.get("showAgentHubTasks")}
              disabled={p.off}
              onChange={(v) => p.set("showAgentHubTasks", v)}
            />
          }
        />
      </PsGroup>
    </>
  );
}

/**
 * //todo: "Glow at the edges" (the prototype's `aura`) has no preference key
 * on the desktop either, so it is not drawn.
 */
export function FocusPage() {
  const p = usePrefs();
  return (
    <>
      <PsGroup title="Session">
        <PsPick
          title="Length"
          value={p.get("len")}
          options={minutes([25, 50, 90])}
          disabled={p.off}
          onChange={(v) => p.set("len", v)}
        />
        <PsPick
          title="Break"
          value={p.get("brk")}
          options={minutes([5, 10, 15])}
          disabled={p.off}
          onChange={(v) => p.set("brk", v)}
        />
        <PsPick
          title="Start sound"
          value={p.get("sound")}
          options={SOUND_OPTIONS}
          disabled={p.off}
          onChange={(v) => p.set("sound", v)}
        />
      </PsGroup>
      <PsGroup title="While a session runs">
        <PsRow
          title="Hide notifications"
          control={
            <PsSwitch
              label="Hide notifications"
              on={p.get("hideAlerts")}
              disabled={p.off}
              onChange={(v) => p.set("hideAlerts", v)}
            />
          }
        />
        <PsRow
          title="Sound when a task snaps"
          desc="A short click as a dragged task lands on the quarter hour."
          control={
            <PsSwitch
              label="Sound when a task snaps"
              on={p.get("snapSound")}
              disabled={p.off}
              onChange={(v) => p.set("snapSound", v)}
            />
          }
        />
        {/* Stored as stopMark (true = still); shown the way round people think of it. */}
        <PsRow
          title="Animate the logo"
          desc="The Needt logo moves gently during a session. Off keeps it still."
          control={
            <PsSwitch
              label="Animate the logo"
              on={!p.get("stopMark")}
              disabled={p.off}
              onChange={(on) => p.set("stopMark", !on)}
            />
          }
        />
      </PsGroup>
      <PhoneBlockingGroup />
    </>
  );
}

/**
 * Notifications. The switches are the columns the worker reads
 * (`NotificationSettings`); they stay off until those have loaded, so a
 * switch never shows a default and then flips a different stored value.
 * //todo: the prototype's master "Notifications on this phone" switch has no
 * column behind it, so it is not drawn.
 */
export function AlertsPage() {
  const mark = useMark();
  const quitGate = useFreshQuitGate();
  const evening = useEveningPushSwitch();
  const alerts = useAlerts();
  const update = useUpdateAlerts();
  const feedback = useFeedbackPromptsSwitch();
  const a = alerts.data;
  const save = (patch: Parameters<typeof update.mutateAsync>[0]) => {
    if (!a) return;
    void update.mutateAsync(patch).then(mark).catch(noop);
  };
  type Key =
    | "reminders"
    | "nudges"
    | "mentions"
    | "weeklyReview"
    | "focusEnded"
    | "system"
    | "channelInApp"
    | "channelPush"
    | "emailNotifications"
    | "quietHours"
    | "digest"
    | "habitReminders"
    | "habitCheckin"
    | "habitMilestones"
    | "habitReengage";
  const row = (title: string, key: Key) => (
    <PsRow
      key={key}
      title={title}
      control={
        <PsSwitch
          label={title}
          on={a?.[key] ?? false}
          disabled={!a}
          onChange={(v) => save({ [key]: v })}
        />
      }
    />
  );
  return (
    <>
      <PhonePushGroup />
      <PsGroup title="Notify me about">
        {row("Reminders", "reminders")}
        {row("Overdue tasks", "nudges")}
        {row("Mentions and shares", "mentions")}
        {row("Weekly check-ins", "weeklyReview")}
        {row("Focus ended", "focusEnded")}
        {row("System", "system")}
      </PsGroup>
      <PsGroup
        title="Where"
        hint="The bell always keeps everything; these decide what also reaches you."
      >
        {row("In the app", "channelInApp")}
        {row("Push", "channelPush")}
      </PsGroup>
      <PsGroup
        title="Feedback"
        hint="Now and then, one short question about Needt. At most once every two weeks."
      >
        <PsRow
          title="Ask me for feedback"
          control={
            <PsSwitch
              label="Ask me for feedback"
              on={feedback.on}
              disabled={feedback.disabled}
              onChange={(v) =>
                void feedback.set(v).then((saved) => saved && mark())
              }
            />
          }
        />
      </PsGroup>
      <PsGroup
        title="Quiet"
        hint={
          a
            ? `Quiet hours ${a.quietStart}–${a.quietEnd}; the digest comes at ${a.digestTime}. Change the times in Settings on a computer.`
            : undefined
        }
      >
        {row("Quiet hours", "quietHours")}
        {row("Daily digest instead of a stream", "digest")}
        {a?.digest ? row("Also email the digest", "emailNotifications") : null}
      </PsGroup>
      {evening.show ? (
        <PsGroup
          title="Evening habits"
          hint="Once a day at 20:00 your time, only when habits are left."
        >
          <PsRow
            title="Habits left today"
            control={
              <PsSwitch
                label="Habits left today"
                on={evening.on}
                disabled={evening.disabled}
                onChange={(v) => void evening.set(v).then(noop)}
              />
            }
          />
        </PsGroup>
      ) : null}
      {quitGate !== "off" ? (
        <PsGroup
          title="Habits"
          hint={
            a
              ? "On the phone these arrive as push notifications. A pull you log in quiet hours still works — only Needt stays quiet."
              : undefined
          }
        >
          {row("Reminders at each habit's time", "habitReminders")}
          {row("Evening check-in", "habitCheckin")}
          {a?.habitCheckin ? (
            <PsPick
              title="Check-in at"
              value={a.habitCheckinTime}
              options={checkinTimeOptions(a.habitCheckinTime)}
              onChange={(v) => save({ habitCheckinTime: v })}
              data={{ "data-ps-checkin-time": "" }}
            />
          ) : null}
          {row("Milestones", "habitMilestones")}
          {row("Been a while", "habitReengage")}
        </PsGroup>
      ) : null}
      <PhoneWhatsNewGroup />
    </>
  );
}

/**
 * Data & privacy. Export tasks and the full export use the routes the desktop
 * uses (Tasks as CSV or JSON). //todo: Documents as Markdown, Import and
 * "Download everything again" have nothing behind them on the desktop either.
 */
export function DataPage() {
  const mark = useMark();
  const settings = useSettings();
  const setPref = useSetPref();
  const [busy, setBusy] = useState(false);
  const going = useRef(false);

  const requestAll = async () => {
    if (going.current) return;
    going.current = true;
    setBusy(true);
    try {
      await sendJson("/api/account/export", "POST");
      notify.success("Export requested. We will email you a download link.");
    } catch (error) {
      notify.error(
        error instanceof Error ? error.message : "Could not start the export."
      );
    } finally {
      going.current = false;
      setBusy(false);
    }
  };

  return (
    <>
      <PsGroup
        title="Export"
        hint="Everything you have in Needt is yours to take with you."
      >
        <PsRow
          title="Tasks"
          desc="Every task with its project, estimate and dates."
          control={
            <>
              <a
                className="pk-btn is-chip"
                href="/api/export/tasks?includeCompleted=true&format=csv"
                download="needt-tasks.csv"
                data-ps-export-csv=""
              >
                <LuDownload size={14} aria-hidden />
                <span className="pk-btn-cut">CSV</span>
              </a>
              <a
                className="pk-btn is-chip"
                href="/api/export/tasks?includeCompleted=true"
                download="needt-tasks.json"
              >
                <LuDownload size={14} aria-hidden />
                <span className="pk-btn-cut">JSON</span>
              </a>
            </>
          }
        />
        <PsRow
          title="Export all"
          desc="Tasks, documents, habits, boards and settings in one file, sent by email."
          control={
            <PkButton
              kind="chip"
              icon={<LuDownload size={14} aria-hidden />}
              disabled={busy}
              onClick={() => void requestAll()}
              data-ps-export-all=""
            >
              Email me
            </PkButton>
          }
        />
      </PsGroup>
      <PhoneArchivedProjects />
      <PsGroup title="Privacy">
        <PsRow
          title="Share usage data"
          desc="Anonymous counts of which features get used. Never the content of your tasks, documents or mail."
          control={
            <PsSwitch
              label="Share usage data"
              on={readPref(settings.data?.prefs, "usage")}
              disabled={!settings.data}
              onChange={(v) =>
                void setPref("usage", v)
                  .then((saved) => saved && mark())
                  .catch(noop)
              }
            />
          }
        />
      </PsGroup>
      <PhoneMemoriesGroup />
    </>
  );
}

/** The same table the key handler and the keyboard sheet read (shell/keys.ts). */
export function KeysPage() {
  return (
    <>
      {KEY_GROUPS.map((group) => (
        <PsGroup key={group} title={group}>
          {SHELL_SHORTCUTS.filter((s) => s.group === group).map((s) => (
            <PsRow
              key={s.label}
              title={s.label}
              value={
                <span className="ps-keys">
                  {s.keys.map((k, i) => (
                    <span key={i} className="ps-kbd">
                      {k}
                    </span>
                  ))}
                </span>
              }
            />
          ))}
        </PsGroup>
      ))}
    </>
  );
}

/**
 * The build is the SHA baked in at release (`lib/build-info`). What's new
 * opens its sheet over this one (with the accent mark while something is
 * unopened); Help opens the guides on the website in a new tab.
 */
export function AboutPage() {
  const { news } = usePs();
  const unseen = useWhatsNewUnseen();
  const store = useStoreDistribution();
  return (
    <PsGroup>
      <PsRow title="Version" value={currentBuildLabel()} />
      <PsRow
        title="What's new"
        value={
          unseen ? (
            <span className="sb-acct-dot" aria-label="New" role="img" />
          ) : null
        }
        onOpen={news}
        data={{ "data-ps-news-open": "" }}
      />
      {store ? null : <PsRow title="Help" out onOpen={openHelp} />}
      <PsRow title="Terms" out onOpen={() => window.open("/terms", "_blank")} />
      <PsRow
        title="Privacy"
        out
        onOpen={() => window.open("/privacy", "_blank")}
      />
      <PsRow
        title="Support"
        out
        onOpen={() => window.open("/support", "_blank")}
      />
      <PsRow
        title="Subprocessors"
        out
        onOpen={() => window.open("/subprocessors", "_blank")}
      />
    </PsGroup>
  );
}

/** Settings → Music on the phone: the desktop section's rows, phone-drawn. */
export function MusicPage() {
  const m = useMusicControl();
  return (
    <>
      <PsGroup title={MUSIC_COPY.playback} hint={MUSIC_COPY.playbackHint}>
        <PsRow
          title={MUSIC_COPY.volume}
          control={
            <span className="settings-music-vol">
              <FcVolume
                value={m.volume}
                onChange={m.setVolume}
                disabled={m.off}
              />
            </span>
          }
        />
        <PsRow
          title={MUSIC_COPY.listen}
          desc={
            !m.can
              ? MUSIC_COPY.noAudio
              : m.running
                ? MUSIC_COPY.listenRunning
                : MUSIC_COPY.listenDesc
          }
          control={
            m.can && !m.running ? (
              <PkButton
                small
                onClick={m.toggleListen}
                disabled={m.off || m.sound === "off"}
                icon={
                  m.listening ? (
                    <LuPause size={14} aria-hidden="true" />
                  ) : (
                    <LuPlay size={14} aria-hidden="true" />
                  )
                }
              >
                {m.listening ? MUSIC_COPY.stop : MUSIC_COPY.play}
              </PkButton>
            ) : undefined
          }
        />
      </PsGroup>
      {SOUND_GROUPS.map((g) => (
        <PsGroup
          key={g.id}
          title={g.id === "off" ? MUSIC_COPY.sound : soundGroups[g.id]}
          hint={g.id === "off" ? MUSIC_COPY.soundHint : undefined}
        >
          {g.items.map((s) => (
            <PsRow
              key={s}
              glyph={
                <span className="settings-music-glyph">
                  <SoundGlyph sound={s} size={16} />
                </span>
              }
              title={soundNames[s]}
              desc={s === "off" ? undefined : soundNotes[s]}
              value={
                m.sound === s ? (
                  <LuCheck size={16} aria-label={MUSIC_COPY.selected} />
                ) : undefined
              }
              chevron={false}
              disabled={m.off}
              onOpen={() => m.setSound(s)}
              data={{ "data-music-row": s }}
            />
          ))}
        </PsGroup>
      ))}
    </>
  );
}
