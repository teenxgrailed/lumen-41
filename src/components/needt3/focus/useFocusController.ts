"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { useQueryClient } from "@tanstack/react-query";

import { newDate } from "@/lib/date-utils";
import {
  BREAK_MINUTES,
  FOCUS_VOLUME_PREF,
  type FocusRow,
  type FocusRun,
  type FocusSummary,
  MORE_MINUTES,
  QUICK_MINUTES,
  type Sound,
  clockOf,
  intentionOf,
  lengthFromPref,
  lengthMinutes,
  nextTask,
  openTasks,
  runOf,
  soundOf,
  startedLine,
  summaryOf,
  tabTitle,
  taskOf,
  volumeOf,
} from "@/lib/needt3/focus";
import {
  FOCUS_DONE_PARAM,
  MORE_FOCUS_MINUTES,
  canFocusMore,
  readFocusDoneParam,
  shouldAskDone,
  withoutFocusDoneParam,
} from "@/lib/needt3/focus-done";
import {
  useFocusActions,
  useFocusSession,
  useFocusStats,
} from "@/lib/needt3/hooks/focus";
import {
  useSetPref,
  useSettings,
  useTimeZone,
} from "@/lib/needt3/hooks/settings";
import { usePersonTasks, useUpdateTask } from "@/lib/needt3/hooks/tasks";
import type { V3Task } from "@/lib/needt3/map";
import { visibleInterval } from "@/lib/needt3/page-activity";
import { qk } from "@/lib/needt3/query-keys";
import { notify } from "@/lib/notifications";

import { useNeedt3Ui } from "@/store/needt3-ui";

import { readPref } from "../settings/derive";
import { type SetupDraft, useFocusWindow } from "./store";
import { finish as copy } from "./strings";

/** A session this far past its end, found on load, is closed quietly. */
const STALE_MS = 60_000;

/**
 * The running session as the clock sees it: the server's row and a `now`
 * that moves every second while the clock moves. One tick per reader, so the
 * sidebar pill and the window each keep their own and neither waits on the
 * other.
 */
export function useFocusRun() {
  const query = useFocusSession();
  const session = query.data ?? null;
  const [nowMs, setNowMs] = useState(() => newDate().getTime());
  const ticking = !!session && !session.pausedAt;
  const id = session?.id;
  const pausedAt = session?.pausedAt;
  useEffect(() => {
    // `id` and `pausedAt` are not read: a new session or a pause re-reads now.
    void id;
    void pausedAt;
    setNowMs(newDate().getTime());
    if (!ticking) return undefined;
    // Seconds are shown, so it ticks while the tab is visible and not at all
    // while it is hidden (it reads the clock once on the way back).
    return visibleInterval(() => setNowMs(newDate().getTime()), 1000);
  }, [ticking, id, pausedAt]);
  const run = useMemo(
    () => (session ? runOf(session, nowMs) : null),
    [session, nowMs]
  );
  return { session, run, nowMs, loading: query.isLoading };
}

/**
 * Starts a session from anywhere that is not the window's own setup (Home's
 * Start focus, a task's sheet, the phone's Next up): 25 minutes on the task,
 * the window opens on its clock, and one notice says so. A session that is
 * already running is not replaced; the window just opens on it.
 */
export function useStartFocus() {
  const qc = useQueryClient();
  const actions = useFocusActions();
  const setOpen = useNeedt3Ui((s) => s.setFocusOpen);
  return useCallback(
    async (task: { id: string; title: string }, minutes = QUICK_MINUTES) => {
      if (qc.getQueryData(qk.focusSession())) {
        setOpen(true);
        return null;
      }
      const row = await actions.start({
        taskId: task.id,
        intention: task.title,
        plannedMinutes: minutes,
      });
      if (!row) return null;
      useFocusWindow.getState().reset();
      setOpen(true);
      notify.success(startedLine(minutes, task.title));
      return row;
    },
    [qc, actions, setOpen]
  );
}

export type FocusView = "setup" | "run" | "end";

/**
 * Everything the Focus window keeps that must outlive a face swap, created
 * once by `FocusHost` above the desktop / phone switch and handed to either
 * face: the session (the server's, derived second by second), the form, the
 * End view, the End session confirm, the tab title, and what happens when the
 * clock runs out. A face draws; it owns nothing.
 */
export function useFocusController() {
  const tz = useTimeZone();
  const open = useNeedt3Ui((s) => s.focusOpen);
  const setOpen = useNeedt3Ui((s) => s.setFocusOpen);
  const tasksQuery = usePersonTasks();
  const tasks = tasksQuery.data;
  const settings = useSettings();
  const setPref = useSetPref();
  const actions = useFocusActions();
  const updateTask = useUpdateTask();
  const qc = useQueryClient();
  const ui = useFocusWindow();
  const { session, run, nowMs } = useFocusRun();

  const view: FocusView = run ? "run" : ui.summary ? "end" : "setup";
  const task = run ? taskOf(tasks, run) : null;
  const stats = useFocusStats(open && view === "end");

  /* ---------- the form ---------- */
  const prefs = settings.data?.prefs;
  const openList = useMemo(() => openTasks(tasks), [tasks]);
  const base: SetupDraft = useMemo(() => {
    const { len, custom } = lengthFromPref(readPref(prefs, "len"));
    const first =
      ui.preset && openList.some((t) => t.id === ui.preset)
        ? ui.preset
        : (openList[0]?.id ?? "");
    return { purpose: "", len, custom, taskId: first, strictness: "NORMAL" };
  }, [prefs, ui.preset, openList]);
  const draft = ui.draft ?? base;
  const setDraft = (p: Partial<SetupDraft>) =>
    useFocusWindow.getState().patch({
      draft: { ...(useFocusWindow.getState().draft ?? base), ...p },
    });
  const rawSound = prefs?.focusAmbient;
  const sound: Sound = soundOf(rawSound);
  const hide = readPref(prefs, "focusHideOthers");
  const setSound = (v: Sound) => void setPref("focusAmbient", v);
  const volume = volumeOf(prefs?.[FOCUS_VOLUME_PREF]);
  const setVolume = (v: number) => void setPref(FOCUS_VOLUME_PREF, volumeOf(v));
  const setHide = (v: boolean) => void setPref("focusHideOthers", v);

  /* ---------- ending ---------- */
  // What the closures below read, as of the latest render.
  const live = useRef({ session, run, tasks, ui, open });
  live.current = { session, run, tasks, ui, open };
  const finishing = useRef<string | null>(null);
  // The session this tab ended itself: its disappearing is not "elsewhere".
  const endedHere = useRef<string | null>(null);

  const finish = useCallback(
    async (how: FocusSummary["how"], quiet = false, taskDone = false) => {
      const { session: row, run: r, tasks: list } = live.current;
      if (!row || !r || finishing.current === r.id) return false;
      finishing.current = r.id;
      const t = taskOf(list, r);
      const title = r.isBreak ? "Break" : (t?.title ?? r.intention ?? "Focus");
      const summary = summaryOf(
        how === "complete" && r.plannedMinutes != null
          ? { ...r, elapsedSec: r.plannedMinutes * 60 }
          : r,
        title,
        how
      );
      const w = useFocusWindow.getState();
      endedHere.current = r.id;
      // The summary first, so the window already knows what it will show.
      if (!quiet) {
        if (r.isBreak)
          w.patch({
            summary: null,
            note:
              how === "complete"
                ? copy.breaks_over_pick_up_where_you_left_off
                : null,
            preset: w.breakAfter,
            breakAfter: null,
          });
        else w.patch({ summary, askDismissed: taskDone });
        useNeedt3Ui.getState().setFocusOpen(true);
      }
      const ok = await actions.stop(row, how === "complete");
      finishing.current = null;
      if (!ok) {
        endedHere.current = null;
        useFocusWindow.getState().patch({ summary: null, note: null });
        return false;
      }
      useFocusWindow.getState().patch({ confirmEnd: false, endReadyAt: null });
      if (quiet)
        notify.success(
          `Focus session ended · ${summary.minutes} min on “${title}”`
        );
      return true;
    },
    [actions]
  );

  // The clock ran out (and the session is not paused): it is done. A session
  // found long past its end is closed without bringing the window up.
  const due = !!run?.due;
  const runId = run?.id;
  useEffect(() => {
    if (!due || !live.current.run) return;
    const r = live.current.run;
    const over =
      r.plannedMinutes != null
        ? (r.elapsedSec - r.plannedMinutes * 60) * 1000
        : 0;
    void finish("complete", over > STALE_MS && !live.current.open);
  }, [due, runId, finish]);

  // A session that ended in another tab puts the window away.
  const wasRunning = useRef<string | null>(null);
  useEffect(() => {
    const prev = wasRunning.current;
    wasRunning.current = runId ?? null;
    if (prev && !runId && prev !== endedHere.current) {
      useFocusWindow.getState().patch({ confirmEnd: false });
      if (!live.current.ui.summary) useNeedt3Ui.getState().setFocusOpen(false);
    }
  }, [runId]);

  /* ---------- the tab title ---------- */
  const clock = run ? clockOf(run) : null;
  useEffect(() => {
    document.title = tabTitle(document.title, clock);
  }, [clock]);
  useEffect(
    () => () => {
      document.title = tabTitle(document.title, null);
    },
    []
  );

  /* ---------- the controls ---------- */
  const begin = async () => {
    const d = useFocusWindow.getState().draft ?? base;
    const { minutes, bad } = lengthMinutes(d.len, d.custom);
    if (bad) return;
    const t = openList.find((x) => x.id === d.taskId) ?? null;
    const row = await actions.start({
      taskId: t?.id ?? null,
      intention: intentionOf(d.purpose, t),
      plannedMinutes: minutes,
      strictness: d.strictness,
    });
    if (row) useFocusWindow.getState().reset();
  };

  const rethink = () =>
    useFocusWindow.getState().patch({ confirmEnd: false, endReadyAt: null });
  const togglePause = () => {
    if (!session || !run) return;
    rethink();
    void (run.paused ? actions.resume(session) : actions.pause(session));
  };
  const more = () => {
    if (!session) return;
    rethink();
    void actions.extend(session, MORE_MINUTES);
  };
  /**
   * End session: the clock has run out, or it is a break, and it ends at once;
   * a session with time left asks once ("End now? 12 min focused so far") and
   * the confirm ends it. No wait, no second press (the server agrees: a normal
   * session never holds an early end). A Timeout session's confirm counts the
   * server's wait down first; a Deep Focus one cannot be ended early.
   */
  const stop = () => {
    if (!session || !run) return undefined;
    if (run.due) return finish("complete");
    if (run.isBreak) return finish("stopped");
    if (run.strictness === "DEEP_FOCUS") return undefined;
    // Already asking: asking the server again would lengthen the wait.
    if (useFocusWindow.getState().confirmEnd) return undefined;
    useFocusWindow.getState().patch({ confirmEnd: true, endReadyAt: null });
    if (run.strictness === "TIMEOUT")
      void actions.requestStop(session).then((wait) => {
        if (wait == null) return rethink();
        useFocusWindow
          .getState()
          .patch({ endReadyAt: newDate().getTime() + wait * 1000 });
      });
    return undefined;
  };
  const endNow = () => {
    if (!session || !run) return undefined;
    if (run.strictness === "TIMEOUT" && !run.due) {
      const ready = useFocusWindow.getState().endReadyAt;
      if (ready == null || newDate().getTime() < ready) return undefined;
    }
    return finish(run.due ? "complete" : "stopped");
  };
  const keepGoing = () => rethink();

  /* ---------- a full-time task was ticked while its session runs ---------- */
  // The server leaves a full-time task's session running when the task is
  // done (any device, the API, MCP): this asks what to do with the time left.
  const fullTimeLeftMin =
    run &&
    !run.isBreak &&
    !run.due &&
    // A locked session has no "End now" to offer.
    run.strictness !== "DEEP_FOCUS" &&
    run.leftSec != null &&
    task?.done &&
    task.fullTimeOn &&
    ui.fullTimeKept !== run.id
      ? Math.max(1, Math.ceil(run.leftSec / 60))
      : null;
  const askingFullTime = fullTimeLeftMin != null;
  const askedFor = useRef<string | null>(null);
  useEffect(() => {
    if (!askingFullTime || !runId || askedFor.current === runId) return;
    askedFor.current = runId;
    // The ask is in the window: bring it up if it is folded into the pill.
    useNeedt3Ui.getState().setFocusOpen(true);
  }, [askingFullTime, runId]);
  const keepGoingFullTime = () => {
    if (run) useFocusWindow.getState().patch({ fullTimeKept: run.id });
  };
  const endFullTimeNow = () => {
    if (run?.strictness !== "TIMEOUT") return finish("stopped");
    // The same wait as End session: put this ask away and start it.
    keepGoingFullTime();
    return stop();
  };

  /* ---------- "Done with <task>?" ---------- */
  const askTask = ui.summary?.taskId
    ? (tasks ?? []).find((t) => t.id === ui.summary?.taskId)
    : undefined;
  const asking =
    !!ui.summary &&
    !ui.askDismissed &&
    shouldAskDone({
      taskId: ui.summary.taskId,
      task: askTask,
      isBreak: false,
    });
  /** Completes a task; one notice with Undo says so. */
  const completeTask = useCallback(
    async (target: { id: string; title: string }) => {
      try {
        const saved = await updateTask.mutateAsync({
          id: target.id,
          patch: { done: true },
        });
        notify.success(`Done · ${target.title}`, {
          action: { label: "Undo", onClick: () => void saved.undo() },
        });
        return true;
      } catch {
        // The mutation has already reported the failure and rolled back.
        return false;
      }
    },
    [updateTask]
  );
  const markDone = () => (askTask ? completeTask(askTask) : undefined);
  /**
   * Done, from the running screen: the session ends and the task is ticked
   * in one press. The session goes first (a stop that fails leaves the task
   * alone); the End view then skips the "Done with ...?" question it would
   * ask about a task that is being closed.
   */
  const doneTask = async () => {
    const { run: r, tasks: list } = live.current;
    const t = r && !r.isBreak ? taskOf(list, r) : null;
    if (!t) return;
    // A strict session is not ended from here: completing the task ends it on
    // the server, with no wait (completion-ends-focus).
    if (r!.strictness !== "NORMAL" && !r!.due) {
      if (await completeTask(t))
        void qc.invalidateQueries({ queryKey: qk.focusSession() });
      return;
    }
    const ended = await finish(r!.due ? "complete" : "stopped", false, true);
    if (ended) await completeTask(t);
  };
  const notYet = () => useFocusWindow.getState().patch({ askDismissed: true });
  /** Another quarter hour on the same task; only after the clock ran out. */
  const focusMore = async () => {
    const w = useFocusWindow.getState();
    if (!w.summary || !askTask || !canFocusMore(w.summary.how)) return;
    const row = await actions.start({
      taskId: askTask.id,
      intention: askTask.title,
      plannedMinutes: MORE_FOCUS_MINUTES,
    });
    if (row) useFocusWindow.getState().reset();
  };
  /** Leaving the End view without answering: one notice keeps the question. */
  const remindDone = () => {
    const w = useFocusWindow.getState();
    if (!asking || !askTask || w.askDismissed) return;
    notify.info(`Done with ${askTask.title}?`, {
      dedupeKey: `focus-done-${askTask.id}`,
      action: { label: "Done", onClick: () => void completeTask(askTask) },
    });
  };

  // A Focus-ended push opens the app on `?focusDone=<taskId>`: show the ask
  // once the tasks are known, then take the parameter off the address.
  const linkHandled = useRef(false);
  useEffect(() => {
    if (linkHandled.current || !tasks) return;
    linkHandled.current = true;
    const id = readFocusDoneParam(window.location.search);
    if (!id) return;
    const url = new URL(window.location.href);
    url.searchParams.delete(FOCUS_DONE_PARAM);
    window.history.replaceState(
      window.history.state,
      "",
      `${url.pathname}${withoutFocusDoneParam(window.location.search)}${url.hash}`
    );
    const t = tasks.find((x) => x.id === id);
    if (
      live.current.run ||
      !shouldAskDone({ taskId: id, task: t, isBreak: false })
    )
      return;
    useFocusWindow.getState().patch({
      summary: {
        minutes: 0,
        title: t!.title,
        taskId: id,
        how: "complete",
        bare: true,
      },
      askDismissed: false,
    });
    useNeedt3Ui.getState().setFocusOpen(true);
  }, [tasks]);

  const takeBreak = async () => {
    const w = useFocusWindow.getState();
    const next = nextTask(tasks, w.summary?.taskId ?? null);
    const row = await actions.start({
      taskId: null,
      intention: "Break",
      plannedMinutes: BREAK_MINUTES,
      isBreak: true,
    });
    if (row) w.patch({ summary: null, breakAfter: next?.id ?? null });
  };
  const pickNext = (t: V3Task) =>
    useFocusWindow
      .getState()
      .patch({ summary: null, preset: t.id, note: null, draft: null });
  const done = () => {
    remindDone();
    useFocusWindow.getState().patch({ summary: null });
    setOpen(false);
  };
  /** Esc, the backdrop, ×, Minimise: a running session folds into the pill. */
  const close = () => {
    // Esc backs out of the End session confirm before it folds the window.
    if (view === "run" && useFocusWindow.getState().confirmEnd) {
      rethink();
      return;
    }
    if (view === "end") {
      remindDone();
      useFocusWindow.getState().patch({ summary: null });
    }
    setOpen(false);
  };

  return {
    open,
    view,
    tz,
    nowMs,
    tasks: tasks ?? [],
    openList,
    run: run as FocusRun | null,
    row: session as FocusRow | null,
    task,
    ui,
    draft,
    setDraft,
    sound,
    setSound,
    volume,
    setVolume,
    hide,
    setHide,
    stats: stats.data ?? null,
    asking,
    askingFullTime,
    fullTimeLeftMin,
    keepGoingFullTime,
    endFullTimeNow,
    askTask: askTask ?? null,
    markDone,
    doneTask,
    notYet,
    focusMore,
    begin,
    togglePause,
    more,
    stop,
    endNow,
    keepGoing,
    takeBreak,
    pickNext,
    done,
    close,
    /** The ids the End view's "Next task" would pick. */
    next: view === "end" ? nextTask(tasks, ui.summary?.taskId ?? null) : null,
  };
}

export type FocusController = ReturnType<typeof useFocusController>;
