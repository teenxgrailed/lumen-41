"use client";

import {
  Fragment,
  type ReactNode,
  useCallback,
  useMemo,
  useRef,
  useState,
} from "react";

import { useRouter } from "next/navigation";

import { FiCalendar, FiPlus } from "react-icons/fi";

import { useStartFocus } from "@/components/needt3/focus/useFocusController";
import { RichMenu } from "@/components/needt3/menu/RichMenu";
import { openPaywall } from "@/components/needt3/paywall/store";
import { HomeFaces } from "@/components/needt3/phone/home/HomeFaces";
import { clockAt } from "@/components/needt3/phone/home/clock";
import type {
  HomeController,
  HomeTab,
} from "@/components/needt3/phone/home/useHomeController";
import { readPref } from "@/components/needt3/settings/derive";
import { StScreen } from "@/components/needt3/states/StScreen";
import { Task } from "@/components/needt3/task/Task";
import { TaskViewGear } from "@/components/needt3/task/TaskViewGear";
import { useNeedtReducedMotion } from "@/components/providers/MotionRuntime";

import { addDays, liveHabits, moveDay, project } from "@/lib/needt3/derive";
import { highEnergyHours } from "@/lib/needt3/energy";
import { type RailTile, shownRailTiles } from "@/lib/needt3/home-blocks";
import { useSchedule } from "@/lib/needt3/hooks/account";
import { useAiAvailable } from "@/lib/needt3/hooks/ai-availability";
import { useNow } from "@/lib/needt3/hooks/clock";
import { useDailyNote } from "@/lib/needt3/hooks/daily-note";
import { useCreateDoc } from "@/lib/needt3/hooks/docs";
import { useEvents } from "@/lib/needt3/hooks/events";
import {
  useAdvanceReview,
  useFirstReplanHints,
} from "@/lib/needt3/hooks/first-replan";
import {
  useCheckins,
  useHabits,
  useToggleHabitToday,
} from "@/lib/needt3/hooks/habits";
import { useHighlight, useSetHighlight } from "@/lib/needt3/hooks/highlight";
import { useHomeBlocks } from "@/lib/needt3/hooks/home-blocks";
import { useMissedKeep } from "@/lib/needt3/hooks/missed-keep";
import { useNewTasksMode } from "@/lib/needt3/hooks/new-tasks";
import { usePersonalDay } from "@/lib/needt3/hooks/personal";
import { usePlan } from "@/lib/needt3/hooks/plan";
import { usePlanDay } from "@/lib/needt3/hooks/plan-day";
import { useProjects } from "@/lib/needt3/hooks/projects";
import { useSettings, useTimeZone } from "@/lib/needt3/hooks/settings";
import { useTaskView } from "@/lib/needt3/hooks/task-view";
import { usePersonTasks, useUpdateTask } from "@/lib/needt3/hooks/tasks";
import { useWeather } from "@/lib/needt3/hooks/weather";
import { useWeekFocus } from "@/lib/needt3/hooks/week-focus";
import type { V3Task } from "@/lib/needt3/map";
import { lateHead } from "@/lib/needt3/new-tasks";
import { offersTrial } from "@/lib/needt3/paywall";
import { projectColor } from "@/lib/needt3/project-color";
import { countsAsOverdue } from "@/lib/needt3/task-day";
import { showsTask } from "@/lib/needt3/task-view";
import { todayLine } from "@/lib/needt3/today";
import { weekStartOf } from "@/lib/needt3/week-focus";
import { notify } from "@/lib/notifications";
import type { DayBand } from "@/lib/personal-time-days";

import { useNeedt3Ui } from "@/store/needt3-ui";

import { type PeekAnchor, PersonalPeek } from "../personal/PersonalPeek";
import { PersonalDay } from "../personal/PersonalQuickAdd";
import { Segmented } from "../shell/Segmented";
import {
  StarterGameSlot,
  useStarterGameCard,
} from "../starter-game/StarterGameSlot";
import { EndDayNudge } from "./EndDayNudge";
import { FirstReplanCard } from "./FirstReplanCard";
import {
  Capped,
  EmptyDay,
  Fold,
  InboxCard,
  NextUpNone,
  NotesLine,
  PlanButton,
  type ProState,
  WeekLoad,
  WeekStats,
} from "./HomeParts";
import {
  DayCount,
  MissedLine,
  OverdueRow,
  RailFrame,
  dominant,
  ratio,
  reviewHour,
} from "./HomeV2";
import { OnboardingResumeBanner } from "./OnboardingResumeBanner";
import { ReviewCard } from "./ReviewCard";
import { SampleBanner } from "./SampleBanner";
import { StatsSheet } from "./Stats";
import { WeekByProject } from "./WeekByProject";
import { briefFactsOf, doneTodayCount } from "./brief";
import { firstEvent } from "./day-line-model";
import {
  EVENING_HOUR,
  capacityFrom,
  chronological,
  dayState,
  dayStats,
  dayStreak,
  dur,
  nextUpNote,
  pickNextUp,
  proFromPlan,
  scheduleItems,
  sectionsOf,
  skipNext,
  splitHome,
  tomorrowFirst,
  weekAhead,
  weekTotals,
} from "./derive";
import { energyDay } from "./energy-day";
import { freeMinutesLeft, hourOfClock, pickFinishNext } from "./finish";
import {
  HaAllDone,
  HaBrief,
  HaEndDaySheet,
  HaHabits,
  HaHighlight,
  HaReviewSheet,
  HaSchedule,
  HaScope,
  HaTimeLeft,
  HaWeather,
  HaWeek,
  haAllDoneOf,
  haHabitsOf,
  haScheduleRows,
  haTaskCard,
  haTimeOf,
  haWeatherOf,
  haWeekOf,
} from "./ha";
import { useHaBrief } from "./ha/useHaBrief";
import { highlightTask } from "./highlight";
import { hhmm, missedToday, nowCardTime, nowKicker, pickNow } from "./now";
import { anytimeOpen, lateMovable, spreadLeads } from "./spread";
import { blockedMinutes, minutesAhead, timeLeft } from "./timeleft";
import { useEndDayNudge } from "./useEndDayNudge";
import { useFinishDay } from "./useFinishDay";
import { useHighlightSuggest } from "./useHighlightSuggest";
import { useHomeStats } from "./useHomeStats";
import { useSpread } from "./useSpread";
import { useWeeklyReview } from "./useWeeklyReview";

/**
 * HOME ($P/HomeToday.jsx). The day on the Tasks layout: a header with the
 * date and the tabs, a summary row (Next up as the main accent, progress and
 * habits beside it), the day's sections on the left and a rail on the right.
 * Day | Week ahead; a closed day says so once and points at tomorrow.
 */

/** A reopened row's return (ms); the strike and the fold are the shared completion's. */
const BACK_MS = 320;

type Tab = HomeTab;

function DesktopHome({
  ctl,
  v2,
  dayFocus,
  evening,
}: {
  ctl: HomeController;
  v2: boolean;
  /** Flag `day_focus`: "Week by project" may be drawn. */
  dayFocus: boolean;
  /** Flag `home_evening_tomorrow`. */
  evening: boolean;
}) {
  const router = useRouter();
  const tz = useTimeZone();
  const reduced = useNeedtReducedMotion();
  const now = useNow();
  // ONE clock for the card, the schedule panel and every list: the person's
  // zone (the saved one, else the browser's), the same function the phone uses.
  const { today, hour: nowHour } = clockAt(now, tz);

  const tasksQuery = usePersonTasks();
  const events = useEvents({ from: today, to: addDays(today, 8) });
  const habitsQuery = useHabits();
  const checkinsQuery = useCheckins();
  const projects = useProjects();
  const settings = useSettings();
  const plan = usePlan();
  const planner = usePlanDay();
  const dailyNote = useDailyNote(today);
  const updateTask = useUpdateTask();
  const toggleHabit = useToggleHabitToday();
  const createDoc = useCreateDoc();
  const { setComposerOpen } = useNeedt3Ui();
  const startFocusOn = useStartFocus();
  const missedKeep = useMissedKeep();

  // The route's controller (created above the face switch, so a resize across
  // 700 px keeps all of it): tab, folds, Skip, the rows playing their exit and
  // the timers that end them.
  const {
    tab,
    setTab,
    fold,
    setFold,
    leaving,
    completion,
    leavesRef,
    back,
    setBack,
    skipped,
    setSkipped,
    closed,
    timers,
  } = ctl;
  const scrollRef = useRef<HTMLDivElement>(null);

  const allTasks = useMemo(() => tasksQuery.data ?? [], [tasksQuery.data]);
  const taskView = useTaskView();
  const blocks = useHomeBlocks();
  const schedule = useSchedule();
  const energyHours = highEnergyHours(schedule.data);
  const split = useMemo(
    () => splitHome(allTasks, today, taskView),
    [allTasks, today, taskView]
  );
  // Overdue and Inbox list open tasks only, so a ticked row would leave them
  // at once. A row still playing its exit reads as open there (hold), and the
  // fold takes it out.
  const { hold } = completion;
  const heldSplit = useMemo(
    () => splitHome(hold(allTasks), today, taskView),
    [hold, allTasks, today, taskView]
  );
  const { late, inbox } = heldSplit;
  leavesRef.current = (t) =>
    late.some((x) => x.id === t.id) || inbox.some((x) => x.id === t.id);
  // heavy tasks first in the high-energy hours, light ones later; only on the
  // default (time) order, never over a sort the person chose
  const day =
    taskView.sort === "time"
      ? energyDay(split.day, today, nowHour, energyHours)
      : split.day;
  const leavingIds = useMemo(() => new Set(Object.keys(leaving)), [leaving]);

  // One hint at a time (new accounts with the first-replan demo): the replan
  // card, the "Replanned" card, the sample-day note and the Sunday review each
  // wait for the one before to be closed. Only then the highlight and the
  // end-of-day nudge show. `current` is null for everybody else.
  const hint = useFirstReplanHints().current;
  const firstReplanHold = hint !== null;

  // One rule for every section: it lists open tasks (plus a row still playing
  // its exit) and a section with nothing open is not drawn at all.
  // The day's highlight has its own card at the top, so it is lifted out of
  // the lists and Next up while it is open.
  const highlight = useHighlight(today);
  const setHighlight = useSetHighlight(today);
  const hlTask = highlightTask(allTasks, highlight.data?.taskId);
  // Home v2 has no separate highlight card, so nothing is lifted out of the
  // lists; the flag off keeps the card and the lift as they were.
  const hlOpenId = !v2 && hlTask && !hlTask.done ? hlTask.id : null;
  const shown = (t: V3Task) =>
    (!t.done || !!leaving[t.id]) && t.id !== hlOpenId;
  const lateOpen = late.filter((t) => !leaving[t.id]);
  const dayOpen = day.filter((t) => !t.done && !leaving[t.id]);
  // Next up keeps the task just ticked on its card while it is struck, then
  // moves on as the row folds. A row that stays struck in its list does not
  // hold the card.
  const stays = (t: V3Task) =>
    leaving[t.id] === "strike" && !!completion.departing[t.id];
  const pickLate = late.filter((t) => !leaving[t.id] || stays(t));
  const pickDay = day.filter((t) => (!t.done && !leaving[t.id]) || stays(t));
  const stats = dayStats(day, today);
  const state = dayState(day, late.length, leavingIds);
  const closedDay = state === "closed";
  const doneToday = day.filter(
    (t) => t.done && !leaving[t.id] && showsTask(t, taskView, today)
  );
  const sections = closedDay ? [] : sectionsOf(day, shown, today);
  // v2: one chronological list and a collapsed Anytime row
  const chrono = chronological(sections);
  const lateShown = late.filter(shown);
  /* "Just the day": the past days' open work is "Left from …", not overdue. */
  const justTheDay = useNewTasksMode().mode === "day";
  const head = lateHead(lateShown, today, justTheDay);
  const leftFrom = head.left;
  const inboxOpen = inbox.filter((t) => !leaving[t.id]);
  const inboxShown = inbox.filter(shown);

  const pick = pickNextUp(
    pickLate.filter((t) => t.id !== hlOpenId),
    pickDay.filter((t) => t.id !== hlOpenId),
    skipped
  );
  const canPlan = allTasks.some((t) => !t.done && !t.isFixed);
  // unknown (loading / failed) is neither Pro nor Free: nothing Pro-only is
  // unlocked and nothing is upsold until the plan is known
  const pro: ProState = proFromPlan(plan.data?.kind);

  const habits = liveHabits(habitsQuery.data ?? []);
  const checkins = checkinsQuery.data ?? [];
  const haHabits = haHabitsOf(habits, checkins, today);
  const habitsKept = haHabits.filter((h) => h.done).length;

  const cap = capacityFrom(settings.data?.prefs);
  const week = weekAhead(allTasks, events.data ?? [], today, cap);
  const totals = weekTotals(week);
  const ahead =
    evening && !dayOpen.length && nowHour >= EVENING_HOUR
      ? tomorrowFirst(
          allTasks.filter((t) => showsTask(t, taskView, today)),
          today
        )
      : null;
  const weekOpen = week.reduce(
    (s, w) => s + w.tasks.filter((t) => !t.done).length,
    0
  );
  const sched = scheduleItems(
    day.filter((t) => !t.noSlot),
    events.data ?? [],
    today
  );
  // A finished day offers the best next tasks (not the one already on Next up)
  const finish = useFinishDay({ late: lateOpen, day, today });
  const finishPicks = closedDay
    ? pickFinishNext(
        allTasks,
        today,
        freeMinutesLeft(
          cap,
          today,
          nowHour,
          sched.filter((x) => x.event)
        )
      )
        .filter((p) => p.task.id !== pick?.task.id)
        .slice(0, 3)
    : [];
  // Pro's morning brief: asked for once, in the morning, only when AI can answer
  const aiAvailable = useAiAvailable();
  const briefFacts = briefFactsOf({
    late: lateOpen,
    day,
    freeMinutes: freeMinutesLeft(
      cap,
      today,
      nowHour,
      sched.filter((x) => x.event)
    ),
    schedule: sched,
    nowHour,
  });
  const haBrief = useHaBrief({
    today,
    nowHour,
    doneToday: doneTodayCount(allTasks, today),
    pro,
    aiAvailable: aiAvailable.data,
    facts: briefFacts,
  });
  const weekFocus = useWeekFocus(
    weekStartOf(today, settings.data?.weekStartDay ?? "monday")
  );
  const suggest = useHighlightSuggest({
    tasks: allTasks,
    today,
    nowHour,
    // v2 draws no highlight card, so no suggestion is asked for (an AI action)
    known: highlight.isFetched && !v2,
    hasHighlight: !!highlight.data,
    accept: (id) => void setHighlight.set(id),
    weekFocus: weekFocus.data?.focuses,
    ai: pro === true && aiAvailable.data === true,
  });
  const personal = usePersonalDay(today);
  const [bandPeek, setBandPeek] = useState<{
    band: DayBand;
    anchor: PeekAnchor;
  } | null>(null);
  const openBand = useCallback((band: DayBand, el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    setBandPeek({
      band,
      anchor: { top: r.top, left: r.left, right: r.right },
    });
  }, []);
  const left = timeLeft({
    capacity: freeMinutesLeft(cap, today, nowHour, []),
    blocked: blockedMinutes(
      personal,
      Math.max(nowHour, hourOfClock(cap.start)),
      hourOfClock(cap.end)
    ),
    eventsAhead: minutesAhead(
      sched.filter((x) => x.event),
      nowHour
    ),
    openTasks: dayOpen,
    day: today,
  });
  // Overbooked: Spread gives today's untimed tasks (and, from the Overdue
  // section, the late ones) the next days with room; one Undo puts them back.
  const spreader = useSpread();
  const overbooked = !!left?.over;
  const anytimeIds = anytimeOpen(dayOpen, today)
    .filter((t) => t.id !== hlOpenId)
    .map((t) => t.id);
  const lateIds = lateMovable(lateOpen).map((t) => t.id);
  const spreadFirst = spreadLeads(overbooked, lateIds.length);
  const city = readPref(settings.data?.prefs, "city");
  const weather = useWeather(city);
  const wx = haWeatherOf({
    city,
    weather: weather.data,
    first: firstEvent(events.data ?? [], today, nowHour),
  });
  const nudge = useEndDayNudge({
    today,
    nowHour,
    hidden: closedDay || finish.open,
  });
  const hueOf = (id: string | null) => {
    const p = project(id, projects.data ?? []);
    return p ? projectColor(p.id, p.color) : "var(--text-muted)";
  };

  const open = useCallback(
    (id: string) => router.push(`/tasks?task=${id}`),
    [router]
  );
  const newTask = () => setComposerOpen(true);
  const starter = useStarterGameCard();
  // A locked feature opens the Pro sheet, on what was asked for.
  const upgradePlan = () => openPaywall("Plan my day");
  const upgradeWeek = () => openPaywall("Week load");
  // Plan my day runs the real scheduler (preview, apply, one Undo); it is a
  // Pro action, so a Free person never reaches it (PlanButton opens the plans).
  const planDay = () => void planner.plan();
  const openNote = async () => {
    const id = await dailyNote.open();
    if (id) router.push(`/pages/${id}`);
  };
  const streak = dayStreak(allTasks, today);
  const homeStats = useHomeStats(allTasks.filter((t) => t.done).length);
  const review = useWeeklyReview({
    today,
    late: lateOpen,
    day,
    stats: homeStats.week,
    tasks: allTasks,
    projects: projects.data ?? [],
    streak: streak.n,
  });
  // v2: the Sunday review waits for the evening (from 18:00 local). Until
  // then it counts as not shown, so the first-replan hints do not wait on it.
  const reviewShown = review.show && (!v2 || reviewHour(nowHour));
  useAdvanceReview(reviewShown, true);
  const hlSub = (t: V3Task, tail: string) =>
    [project(t.projectId, projects.data ?? [])?.name, tail]
      .filter(Boolean)
      .join(" · ");
  const restToday = Math.max(
    0,
    dayOpen.length + lateOpen.length - (pick && !leaving[pick.task.id] ? 1 : 0)
  );
  const nextSub = !pick
    ? ""
    : pickLate.includes(pick.task)
      ? nextUpNote(pick, nowHour, today)
      : hlSub(pick.task, restToday ? `then ${restToday} more today` : "") ||
        nextUpNote(pick, nowHour, today);
  const timeCard = haTimeOf({
    left,
    nowHour,
    start: hourOfClock(cap.start),
    end: hourOfClock(cap.end),
  });
  const weekCard = haWeekOf({
    stats: homeStats.week,
    today,
    startDay: settings.data?.weekStartDay ?? "monday",
    streak: streak.n,
  });

  const clearTimers = useCallback(
    (id: string) => {
      (timers.current[id] ?? []).forEach(clearTimeout);
      delete timers.current[id];
    },
    [timers]
  );
  const drop = <T,>(
    set: (f: (m: Record<string, T>) => Record<string, T>) => void,
    id: string
  ) =>
    set((m) => {
      const next = { ...m };
      delete next[id];
      return next;
    });

  /**
   * The check is the shared completion (task/useCompletion): the write goes
   * first, always, with its Undo notice; the strike and the fold are only the
   * page catching up. Here only what Home itself keeps: the closed order for
   * "Undo last" and a reopened row's return.
   */
  const check = useCallback(
    (t: V3Task) => {
      clearTimers(t.id);
      completion.check(t);
      if (!t.done) {
        closed.current = closed.current.filter((x) => x !== t.id).concat(t.id);
        return;
      }
      closed.current = closed.current.filter((x) => x !== t.id);
      if (reduced) return;
      setBack((m) => ({ ...m, [t.id]: true }));
      timers.current[t.id] = [
        window.setTimeout(() => {
          drop(setBack, t.id);
          delete timers.current[t.id];
        }, BACK_MS),
      ];
    },
    [completion, reduced, clearTimers, closed, timers, setBack]
  );

  const undoLast = () => {
    const id = closed.current[closed.current.length - 1];
    const t =
      (id ? allTasks.find((x) => x.id === id && x.done) : undefined) ??
      [...day].reverse().find((x) => x.done);
    if (t) check(t);
  };

  const checkById = (id: string) => {
    const t = allTasks.find((x) => x.id === id);
    if (t) check(t);
  };

  /** Plan tomorrow: the Week ahead tab, Tomorrow first and unfolded. */
  const seeTomorrow = () => {
    setTab("week");
    setFold((f) => ({ ...f, [`w${week[0]?.date}`]: false }));
    window.setTimeout(
      () =>
        scrollRef.current?.scrollTo({
          top: 0,
          behavior: reduced ? "auto" : "smooth",
        }),
      60
    );
  };

  //todo: closing the last open part should close the parent, inside the
  // part-toggle mutation (one write, one undo) — not as an effect here that
  // fires on every cache change.

  /** Move every open overdue task onto today; one Undo puts them all back. */
  const moveToToday = async () => {
    const list = late.filter((t) => !t.done && !leaving[t.id]);
    if (!list.length) return;
    // each move stands alone: one failure (already reported and rolled back
    // by the mutation) must not take the others' Undo with it
    const settled = await Promise.allSettled(
      list.map((t) =>
        updateTask.mutateAsync({ id: t.id, patch: moveDay(t, today, today) })
      )
    );
    const moved = settled.flatMap((r) =>
      r.status === "fulfilled" ? [r.value] : []
    );
    if (!moved.length) return;
    notify.success(
      `${moved.length} ${moved.length === 1 ? "task" : "tasks"} moved to today`,
      {
        action: {
          label: "Undo",
          onClick: () => void Promise.allSettled(moved.map((d) => d.undo())),
        },
      }
    );
  };

  const startFocus = () => {
    if (!pick) return;
    // A 25-minute session on the task: the window opens on its clock and one
    // notice says it began (useStartFocus). Nothing claims a start that failed.
    void startFocusOn(pick.task);
  };

  const onHabit = (id: string, done: boolean) =>
    void toggleHabit.mutateAsync({ id, done }).catch(() => undefined);

  const newDoc = async () => {
    try {
      const { result } = await createDoc.mutateAsync({ draft: {} });
      if (result) router.push(`/pages/${result.id}`);
    } catch {
      // the mutation already told the person
    }
  };

  const row = (t: V3Task, isLate = false) => (
    <Task
      key={t.id}
      layout="row"
      task={t}
      late={isLate && (!justTheDay || countsAsOverdue(t, today, true))}
      phase={leaving[t.id]}
      back={back[t.id]}
      onToggle={() => check(t)}
      onOpen={open}
      today={today}
      hideDue={v2 && tab === "day" && !isLate && t.dueDate === today}
    />
  );
  const flip = (k: string) => () => setFold((f) => ({ ...f, [k]: !f[k] }));
  // v2 Anytime: open when nothing on the day has a time (it is then the whole
  // day), closed otherwise. The person's own toggle wins: it stores a boolean.
  const anytimeShown = fold.anytimeOpen ?? chrono.timed.length === 0;
  const flipAnytime = () =>
    setFold((f) => ({ ...f, anytimeOpen: !(f.anytimeOpen ?? anytimeShown) }));

  const planButton = (small?: boolean, primary?: boolean) => (
    <PlanButton
      pro={pro}
      canPlan={canPlan}
      onPlan={planDay}
      onLocked={upgradePlan}
      primary={primary}
      small={small}
      busy={planner.busy}
    />
  );

  const tabs: [Tab, string, number][] = [
    ["day", "Day", stats.left],
    ["week", "Week ahead", weekOpen],
  ];
  const { date: dateLine } = todayLine(
    now,
    tz,
    settings.data?.weekStartDay ?? "monday"
  );

  const v2day = v2 && tab === "day";
  const aux = (
    <>
      {reviewShown && (hint === null || hint === "review") ? (
        <ReviewCard onStart={review.start} onLater={review.later} />
      ) : null}
      {nudge.show && !firstReplanHold ? (
        <EndDayNudge onEndDay={finish.show} onDismiss={nudge.dismiss} />
      ) : null}
      {haBrief.locked || haBrief.lines.length || haBrief.note ? (
        <div className="ha-dk-pad ha-dk-brief">
          <HaScope>
            <HaBrief
              lines={haBrief.lines.slice(0, 1)}
              note={haBrief.note}
              locked={haBrief.locked}
              trial={offersTrial(plan.data)}
              onClose={haBrief.dismiss}
              onUpgrade={() => openPaywall("Morning brief")}
            />
          </HaScope>
        </div>
      ) : null}
    </>
  );
  const allDoneNode = (
    <HaScope>
      <HaAllDone
        {...haAllDoneOf({
          count: day.length,
          focusMinutes: homeStats.week?.days?.find((d) => d.date === today)
            ?.focusMinutes,
          open: {
            late: lateOpen.length,
            inbox: inboxOpen.length,
          },
          picks: finishPicks,
          freeMinutes: freeMinutesLeft(
            cap,
            today,
            nowHour,
            sched.filter((x) => x.event)
          ),
        })}
        onPull={(id) => {
          const p = finishPicks.find((x) => x.task.id === id);
          if (p) void finish.doToday(p);
        }}
        onEndDay={finish.show}
        onSeeTomorrow={seeTomorrow}
        onUndo={undoLast}
      />
    </HaScope>
  );

  // HOME V2: the one Now card. The rule is `pickNow` (now.ts).
  const nowPick = v2day
    ? pickNow({
        schedule: sched,
        dayOpen: pickDay,
        nowHour,
        today,
        skipped,
        // a highlight just ticked keeps the card while its strike plays
        highlight: hlTask
          ? hlTask.done && stays(hlTask)
            ? { ...hlTask, done: false }
            : hlTask
          : null,
      })
    : null;
  const nowTask = nowPick?.task ?? null;
  // Today's tasks whose hour passed: one line, not rows that hang silently.
  const missed = v2day
    ? missedToday(dayOpen, today, nowHour).filter((t) => t.id !== nowTask?.id)
    : [];
  const nowNode = !nowPick ? (
    <NextUpNone closed={closedDay} tomorrow={ahead} />
  ) : nowPick.event ? (
    <HaScope>
      <HaHighlight
        state="nextup"
        kicker={nowKicker(nowPick)}
        card={{
          id: nowPick.event.key,
          title: nowPick.event.title,
          // the kicker already says "Next \u00b7 13:00"
          ...(nowPick.kind === "now" ? { time: hhmm(nowPick.event.at) } : {}),
          dur: dur(nowPick.event.len),
          sub: "On your calendar",
        }}
        onSkip={
          nowPick.canSkip
            ? () =>
                setSkipped((sk) =>
                  nowPick.wrapped ? [nowPick.skipKey] : [...sk, nowPick.skipKey]
                )
            : undefined
        }
        actions={
          <button
            type="button"
            className="ha-btn is-primary is-lg"
            data-hv2-open-calendar=""
            onClick={() => router.push("/calendar")}
          >
            Open calendar
          </button>
        }
      />
    </HaScope>
  ) : nowTask ? (
    <HaScope>
      <HaHighlight
        state="nextup"
        kicker={nowKicker(nowPick)}
        completing={leaving[nowTask.id] === "strike"}
        card={nowCardTime(
          haTaskCard(
            nowTask,
            today,
            nowPick.kind === "highlight"
              ? hlSub(nowTask, "the one thing for today")
              : hlSub(
                  nowTask,
                  dayOpen.length > 1
                    ? `then ${dayOpen.length - 1} more today`
                    : ""
                )
          ),
          nowPick.kind
        )}
        onSkip={
          nowPick.canSkip
            ? () =>
                setSkipped((sk) =>
                  nowPick.wrapped ? [nowPick.skipKey] : [...sk, nowPick.skipKey]
                )
            : undefined
        }
        onStart={() => void startFocusOn(nowTask)}
        onDone={() => check(nowTask)}
        onOpen={() => open(nowTask.id)}
      />
    </HaScope>
  ) : null;

  const lateActs = (
    <span className="hd-late-acts">
      {lateIds.length ? (
        <button
          type="button"
          className={`nx-btn nx-btn-sm ${spreadFirst ? "nx-btn-secondary" : "nx-btn-text"} hd-spread`}
          data-hd-spread=""
          disabled={spreader.busy}
          aria-busy={spreader.busy || undefined}
          onClick={() => void spreader.spread(lateIds)}
        >
          Spread
        </button>
      ) : null}
      <button
        type="button"
        className={`nx-btn nx-btn-sm ${spreadFirst ? "nx-btn-text" : "nx-btn-secondary"} hd-move-today`}
        onClick={() => void moveToToday()}
      >
        Move to today
      </button>
    </span>
  );
  const LATE_NOTE =
    "Move to today puts them all on today. Spread gives each one the next day with room this week.";
  const overdueRow = lateShown.length ? (
    <OverdueRow
      count={head.count}
      left={leftFrom}
      note={LATE_NOTE}
      actions={lateActs}
    >
      <Capped list={lateShown} render={(t) => row(t, true)} />
    </OverdueRow>
  ) : null;

  const lateFold = lateShown.length ? (
    <Fold
      title={leftFrom ?? "Overdue"}
      tone={leftFrom ? undefined : "late"}
      count={leftFrom ? undefined : head.count}
      open={!fold.late}
      onToggle={flip("late")}
      note={LATE_NOTE}
      action={lateActs}
    >
      <Capped list={lateShown} render={(t) => row(t, true)} />
    </Fold>
  ) : null;

  const inboxTile = (
    <InboxCard
      list={inboxShown.slice(0, 3)}
      total={inboxOpen.length}
      phase={leaving}
      onCheck={(t) => checkById(t.id)}
      onOpen={open}
      onAll={() => router.push("/tasks")}
    />
  );
  // The day's rail: the tiles that are on, in the person's order. With none
  // left the rail is not drawn and the main column takes the full width.
  const railTiles: Record<RailTile, ReactNode> = {
    todayBar:
      stats.total > 0 && timeCard ? (
        <HaScope>
          <div className="ha-card" data-ha-today="">
            <div className="ha-dk-card-t">
              <span>Today</span>
              {v2 ? null : (
                <span>
                  {stats.done} of {stats.total}
                </span>
              )}
            </div>
            <HaTimeLeft
              t={timeCard}
              onSpread={
                anytimeIds.length
                  ? () => void spreader.spread(anytimeIds)
                  : undefined
              }
              spreadBusy={spreader.busy}
            />
          </div>
        </HaScope>
      ) : null,
    habits: haHabits.length ? (
      <HaScope>
        <div className="ha-card" data-ha-habits="">
          <div className="ha-dk-card-t">
            <span>Habits</span>
            <span>
              {habitsKept} of {haHabits.length} kept
            </span>
          </div>
          <HaHabits
            habits={haHabits}
            onToggle={onHabit}
            onAdd={() => router.push("/habits")}
          />
        </div>
      </HaScope>
    ) : null,
    week: (
      <HaScope>
        <HaWeek w={weekCard} onOpen={homeStats.show} />
      </HaScope>
    ),
    schedule: (
      <HaScope>
        <HaSchedule
          rows={haScheduleRows({
            items: sched,
            bands: personal,
            nowHour,
            hueOf,
          })}
          onOpen={open}
          onOpenBand={openBand}
          onCalendar={() => router.push("/calendar")}
          footer={<PersonalDay date={today} bands={false} />}
        />
      </HaScope>
    ),
    inbox: inboxTile,
  };
  // HOME V2: every rail panel wears the project-card frame of Tasks: a frame
  // in the hue of the project that fills it most, a ring for its progress.
  const railOut: Record<RailTile, ReactNode> = v2day
    ? {
        todayBar: railTiles.todayBar ? (
          <RailFrame
            label="today"
            hue={hueOf(null)}
            pct={ratio(stats.done, stats.total)}
          >
            {railTiles.todayBar}
          </RailFrame>
        ) : null,
        // habits live on their own cards now, and the week has its own tab:
        // neither is repeated on Today
        habits: null,
        week: null,
        schedule: (
          <RailFrame
            label="schedule"
            hue={hueOf(dominant(sched.map((x) => x.projectId)))}
            pct={ratio(sched.filter((x) => x.done).length, sched.length)}
          >
            {railTiles.schedule}
          </RailFrame>
        ),
        inbox: (
          <RailFrame
            label="inbox"
            hue={hueOf(dominant(inboxOpen.map((t) => t.projectId)))}
            pct={null}
          >
            {railTiles.inbox}
          </RailFrame>
        ),
      }
    : railTiles;
  const rail = shownRailTiles(blocks).filter((id) => railOut[id]);

  return (
    <div className="hd-home hd-screen" data-v3-screen="home">
      <header className="hd-head">
        <RichMenu
          trigger={
            <button
              type="button"
              aria-label="New"
              title="New"
              data-page-add=""
              className="nx-btn nx-btn-secondary page-add"
            >
              <FiPlus size={18} aria-hidden />
            </button>
          }
          items={[
            {
              art: "task",
              title: "New Task",
              sub: "Placed into a free hour",
              kbd: "N",
              onClick: newTask,
            },
            {
              art: "event",
              title: "New Event",
              sub: "Blocks time on your calendar",
              //todo: the event composer lives on the Calendar screen (S3).
              onClick: () => router.push("/calendar"),
            },
            {
              art: "doc",
              title: "New Doc",
              sub: "A page for anything",
              onClick: () => void newDoc(),
            },
            { sep: true },
            {
              art: "task",
              title: "End day",
              sub: "Wrap up, move what is left, leave a note",
              onClick: finish.show,
            },
          ]}
        />
        <div className="hd-titlebox">
          <h1 className="hd-title-h1">{dateLine}</h1>
          {v2day ? <DayCount done={stats.done} total={stats.total} /> : null}
          {blocks.weather ? (
            <span className="ha-dk-wx">
              <HaScope>
                <HaWeather wx={wx} />
              </HaScope>
            </span>
          ) : null}
        </div>
        <span className="hd-head-right">
          <Segmented
            className="wk-tabs hd-tabs"
            label="Home view"
            value={tab}
            onChange={setTab}
            options={tabs.map(([id, label, count]) => ({
              id,
              label,
              count,
              attrs: { "data-hd-tab": id },
            }))}
          />
          {planButton(false, true)}
          <TaskViewGear scope="home" dayFocus={dayFocus} />
        </span>
      </header>

      <StScreen query={tasksQuery} screen="today" kind="list">
        <div ref={scrollRef} className="scroll-inner hd-scroll">
          <OnboardingResumeBanner />
          <SampleBanner />
          {v2day ? null : (
            <>
              <FirstReplanCard />
              {aux}
            </>
          )}
          <div
            className="hd-body"
            data-hd-mode={tab}
            data-hd-rail={rail.length || tab === "week" ? "on" : "off"}
          >
            <div className="hd-col">
              {v2day ? (
                <>
                  <FirstReplanCard />
                  {!firstReplanHold && (blocks.nextUp || closedDay) ? (
                    <div
                      className="hd-cards ha-cards"
                      data-hd-cards=""
                      data-hd-mode={tab}
                      data-hv2-now=""
                    >
                      {closedDay ? allDoneNode : nowNode}
                    </div>
                  ) : null}
                  {!firstReplanHold && missed.length ? (
                    <MissedLine
                      count={missed.length}
                      step={missedKeep.step}
                      tz={tz}
                      onOpen={() =>
                        void missedKeep.preview(missed.map((t) => t.id))
                      }
                      onKeep={() => void missedKeep.keep()}
                      onDismiss={missedKeep.dismiss}
                    />
                  ) : null}
                  <div className="hv2-aux">{aux}</div>
                </>
              ) : !firstReplanHold &&
                (blocks.nextUp || (tab === "day" && closedDay)) ? (
                <div
                  className="hd-cards ha-cards"
                  data-hd-cards=""
                  data-hd-mode={tab}
                >
                  {tab === "day" && closedDay ? (
                    allDoneNode
                  ) : !blocks.nextUp ? null : tab === "day" &&
                    hlTask &&
                    !hlTask.done ? (
                    <HaScope>
                      <HaHighlight
                        state="set"
                        card={haTaskCard(
                          hlTask,
                          today,
                          hlSub(hlTask, "the one thing for today")
                        )}
                        onUnset={() => void setHighlight.set(null)}
                        onStart={() => void startFocusOn(hlTask)}
                        onDone={() => check(hlTask)}
                        onOpen={() => open(hlTask.id)}
                      />
                    </HaScope>
                  ) : tab === "day" && suggest.pick ? (
                    <HaScope>
                      <HaHighlight
                        state="suggest"
                        card={haTaskCard(suggest.pick, today, suggest.reason)}
                        index={suggest.index}
                        count={suggest.count}
                        locked={pro === false}
                        onYes={suggest.accept}
                        onAnother={suggest.another}
                        onUpgrade={() => openPaywall("Highlight suggestions")}
                      />
                    </HaScope>
                  ) : pick ? (
                    <HaScope>
                      <HaHighlight
                        state="nextup"
                        late={pickLate.includes(pick.task)}
                        completing={leaving[pick.task.id] === "strike"}
                        card={haTaskCard(pick.task, today, nextSub)}
                        onSkip={
                          pick.canSkip
                            ? () =>
                                setSkipped((s) =>
                                  skipNext(
                                    s,
                                    pick,
                                    [...lateOpen, ...dayOpen].filter(
                                      (t) => !s.includes(t.id)
                                    ).length
                                  )
                                )
                            : undefined
                        }
                        onStart={startFocus}
                        onDone={() => check(pick.task)}
                        onOpen={() => open(pick.task.id)}
                      />
                    </HaScope>
                  ) : (
                    <NextUpNone closed={closedDay} tomorrow={ahead} />
                  )}
                </div>
              ) : null}

              {dayFocus && blocks.weekByProject && tab === "day" ? (
                <div className="hd-wp" data-hd-wp="">
                  <WeekByProject />
                </div>
              ) : null}

              <div className="hd-main" data-hd-mode={tab}>
                <div key={tab} className="hd-list nx-swap">
                  {tab === "week" ? (
                    week.map((w) => {
                      const list = w.tasks.filter(shown);
                      const openN = w.tasks.filter((t) => !t.done).length;
                      const doneN = w.tasks.length - openN;
                      return (
                        <Fold
                          key={w.date}
                          title={w.title}
                          count={openN}
                          open={!fold[`w${w.date}`]}
                          onToggle={flip(`w${w.date}`)}
                          action={
                            doneN ? (
                              <span className="hd-meta-t">{doneN} done</span>
                            ) : null
                          }
                        >
                          {w.events.map((e) => (
                            <div key={`e${e.id}`} className="hd-week-ev">
                              <span className="hd-week-ev-ico">
                                <EventIcon />
                              </span>
                              <span className="hd-week-ev-title">
                                {e.title}
                              </span>
                              <span className="hd-meta-t hd-num">
                                {e.startAt.slice(11, 16)} · {dur(e.len)}
                              </span>
                            </div>
                          ))}
                          <Capped list={list} render={(t) => row(t)} />
                          {!list.length && !w.events.length ? (
                            <span className="hd-week-none">
                              Nothing planned yet.
                            </span>
                          ) : null}
                        </Fold>
                      );
                    })
                  ) : (
                    <>
                      <StarterGameSlot screen="home" />
                      {state === "empty" && !starter.show && !starter.hold ? (
                        <EmptyDay
                          onNew={newTask}
                          plan={planButton()}
                          tomorrowAt={ahead?.at}
                        />
                      ) : null}

                      {taskView.overdueFirst && !v2 ? lateFold : null}

                      {v2 ? (
                        <>
                          {chrono.timed.length ? (
                            <div className="hv2-list" data-hv2-list="">
                              <Capped
                                list={chrono.timed}
                                render={(t) => row(t)}
                              />
                            </div>
                          ) : null}
                          {chrono.anytime.length ? (
                            <Fold
                              title="Anytime"
                              count={chrono.anytime.length}
                              open={anytimeShown}
                              onToggle={flipAnytime}
                            >
                              <Capped
                                list={chrono.anytime}
                                render={(t) => row(t)}
                              />
                            </Fold>
                          ) : null}
                        </>
                      ) : null}

                      {(v2 ? [] : sections).map(([name, list]) => (
                        <Fold
                          key={name}
                          title={name}
                          count={list.filter((t) => !t.done).length}
                          open={!fold[name]}
                          onToggle={flip(name)}
                          action={
                            <span className="hd-meta-t hd-num">
                              {dur(
                                list
                                  .filter((t) => !t.done)
                                  .reduce(
                                    (s, t) => s + (t.estimatedMinutes || 0),
                                    0
                                  )
                              )}
                            </span>
                          }
                        >
                          <Capped list={list} render={(t) => row(t)} />
                        </Fold>
                      ))}

                      {v2
                        ? overdueRow
                        : taskView.overdueFirst
                          ? null
                          : lateFold}

                      {!closedDay && state !== "empty" ? (
                        <button
                          type="button"
                          className="hd-add hd-add-row"
                          onClick={newTask}
                        >
                          <span className="hd-add-box" />
                          Add a task
                        </button>
                      ) : null}

                      {doneToday.length ? (
                        <Fold
                          title="Done today"
                          count={doneToday.length}
                          open={!fold.done}
                          onToggle={flip("done")}
                        >
                          <Capped list={doneToday} render={(t) => row(t)} />
                        </Fold>
                      ) : null}
                      {v2 ? null : (
                        <NotesLine
                          has={dailyNote.exists}
                          busy={dailyNote.busy}
                          onOpen={() => void openNote()}
                        />
                      )}
                    </>
                  )}
                </div>
              </div>
            </div>
            {rail.length || tab === "week" ? (
              <aside
                className="hd-rail"
                aria-label={
                  tab === "week" ? "The week at a glance" : "Today at a glance"
                }
              >
                <Fragment key={tab}>
                  {tab === "week" ? (
                    <>
                      <WeekStats
                        tasks={totals.tasks}
                        done={totals.done}
                        planned={totals.planned}
                        cap={totals.cap}
                        overdue={lateHead(lateOpen, today, justTheDay).count}
                        left={lateHead(lateOpen, today, justTheDay).left}
                      />
                      <WeekLoad
                        days={week}
                        cap={cap}
                        pro={pro}
                        onCalendar={() => router.push("/calendar")}
                        onUpgrade={upgradeWeek}
                      />
                      {blocks.inbox ? inboxTile : null}
                    </>
                  ) : (
                    rail.map((id) => (
                      <Fragment key={id}>{railOut[id]}</Fragment>
                    ))
                  )}
                </Fragment>
              </aside>
            ) : null}
          </div>
        </div>
      </StScreen>
      <HaEndDaySheet open={finish.open} {...finish.sheet} />
      <HaReviewSheet open={review.open} {...review.sheet} />
      <StatsSheet
        open={homeStats.open}
        onClose={homeStats.close}
        {...homeStats.sheet}
      />
      {bandPeek ? (
        <PersonalPeek
          key={bandPeek.band.key}
          band={bandPeek.band}
          anchor={bandPeek.anchor}
          onClose={() => setBandPeek(null)}
        />
      ) : null}
    </div>
  );
}

const EventIcon = () => <FiCalendar size={13} aria-hidden />;

/**
 * The route's Home. The frame says which face to draw (`usePhoneUi`, read in
 * `HomeFaces`): the phone's day (phone/home) under 700 px, the desktop face
 * otherwise. The phone's state lives in `HomeFaces`, above the switch, so
 * crossing the width loses none of it.
 */
export function HomeScreen({
  v2 = false,
  dayFocus = false,
  evening = false,
}: {
  v2?: boolean;
  /** Flag `day_focus` (read on the server): "Week by project". */
  dayFocus?: boolean;
  /** Flag `home_evening_tomorrow`: tomorrow on an empty evening. */
  evening?: boolean;
}) {
  return (
    <HomeFaces
      v2={v2}
      dayFocus={dayFocus}
      evening={evening}
      desktop={(ctl) => (
        <DesktopHome ctl={ctl} v2={v2} dayFocus={dayFocus} evening={evening} />
      )}
    />
  );
}
