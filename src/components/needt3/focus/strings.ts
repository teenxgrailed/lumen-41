/**
 * The Focus window's copy, read from the prototype's extracted strings
 * (docs/port/prototype/port/strings/en.json, `focus.jsx`) so it is never
 * retyped. A line the extraction did not catch (it joins pieces at run time)
 * is spelled out here once, from focus.jsx.
 */
import { cvDur } from "@/lib/needt3/derive";
import type { FocusStrictness, Sound } from "@/lib/needt3/focus";

import strings from "../../../../docs/port/prototype/port/strings/en.json";

const f = strings["focus.jsx"];

export const sounds = f.FC_SOUNDS;
export const lengths = f.FC_LENGTHS;
export const finish = f.fcFinish;
export const win = f.FocusWindow;
export const setup = f.FcSetup;
export const run = f.FcRun;
export const taskCard = f.FcTaskCard;
export const end = f.FcEnd;

/** focus.jsx FC_RULE, without its promise about the scheduler: no code keeps it. */
export const RULE = "The mark up there stops breathing until the session ends.";
export const CLOSE = "Close";
export const MINIMISE = "Minimise (Esc)";
export const CUSTOM_MIN = "min";
export const START_PILL = strings["Sidebar.jsx"].FocusControl;

/** "50 min session · ends 16:17". */
export const sessionLine = (dur: string, ends: string | null) =>
  ends ? `${dur} ${run.session_ends} ${ends}` : `${dur} session`;

/* Ending early is one press and one confirm; no wait. */
export const endSession = "End session";
export const endBreak = "End break";
export const keepGoing = "Keep going";
/** "End now? 12 min focused so far." */
export const endAsk = (focused: string) => `End now? ${focused} so far.`;
export const focusedSoFar = (dur: string | null) =>
  dur ? `${dur} focused` : "Under a minute focused";

/* How hard the session is to leave (Pro: Timeout and Deep Focus). */
export const modeLabel = "Mode";
export const modes: readonly (readonly [FocusStrictness, string])[] = [
  ["NORMAL", "Normal"],
  ["TIMEOUT", "Timeout"],
  ["DEEP_FOCUS", "Deep Focus"],
];
/** The name the paywall unlocks: "Deep Focus is part of Pro". */
export const modeName = (mode: FocusStrictness) =>
  modes.find(([v]) => v === mode)![1];
export const modeNotes: Record<FocusStrictness, string> = {
  NORMAL: "End it whenever you like.",
  TIMEOUT: "Ending early takes a short wait.",
  DEEP_FOCUS: "No ending early.",
};
/** Said when finishing the chosen task would end a Deep Focus session. */
export const DEEP_WITH_TASK = `${modeNotes.DEEP_FOCUS} Finishing the task still ends it.`;
export const LOCKED = "Deep Focus: locked until the time runs out.";
/** "In focus · Timeout"; a Normal session reads as it always has. */
export const withMode = (kicker: string, mode: FocusStrictness) =>
  mode === "NORMAL" ? kicker : `${kicker} · ${modeName(mode)}`;
export const endSessionIn = (seconds: number) => `${endSession} · ${seconds} s`;

/* The Done ask after a session on a task. */
export const doneAsk = (title: string) => `Done with ${title}?`;
export const doneLabel = "Done";
export const notYet = "Not yet";
export const moreFocus = "+15 min";

/* A full-time task was ticked with focus time left: keep going or end now. */
export const endNow = "End now";
export const fullTimeAskSub = (title: string, plannedMin: number | null) =>
  plannedMin
    ? `${title} is set to run the full ${cvDur(plannedMin)}.`
    : `${title} is set to run the full time.`;

/* The sounds under a session (generated, then the CC0 lo-fi tracks). */
export const soundNames: Record<Sound, string> = {
  off: "Off",
  adhd: "ADHD focus",
  pulse: "Beta pulse",
  brown: "Brown noise",
  pink: "Pink noise",
  rainfall: "Rain",
  stream: "Stream",
  waves: "Waves",
  beta: "Beta beats",
  "lofi-loop": "Lo-fi, hip hop",
  "lofi-chill": "Lo-fi, chill",
  "lofi-rain": "Lo-fi, morning rain",
  "lofi-country": "Lo-fi, countryside",
};
/**
 * One honest line per sound, for the Music settings. The evidence behind each
 * is in docs/focus-sounds.md: only steady noise for ADHD is well studied, and
 * its effect is small; the rest is said as it is.
 */
export const soundNotes: Record<Sound, string> = {
  off: "Silence.",
  adhd: "White noise, the best-studied sound for ADHD. A small effect; without ADHD it can distract.",
  pulse:
    "Pink noise with a 16 Hz pulse. Early evidence from music, not yet tested on noise.",
  brown: "A deep, even rumble. Popular, not studied for focus.",
  pink: "Softer than white noise. Little evidence for focus.",
  rainfall: "Steady rain. Calming; not shown to help focus.",
  stream: "Running water. Lowers stress in studies; focus unproven.",
  waves: "Slow surf on a shore. Relaxing; focus unproven.",
  beta: "A 16 Hz binaural beat. Needs headphones; the evidence is mixed.",
  "lofi-loop": "A short hip hop loop.",
  "lofi-chill": "A slow, chill loop.",
  "lofi-rain": "Lo-fi over rain.",
  "lofi-country": "A calm countryside loop.",
};
export const soundGroups = {
  focus: "Focus",
  noise: "Noise",
  nature: "Nature",
  headphones: "Headphones",
  lofi: "Lo-fi",
} as const;
export const SOUND_LABEL = "Sound";
export const VOLUME_LABEL = "Volume";
export const SOUND_SETTINGS_LABEL = "Music settings";
export const phoneRun = {
  done: "Done",
  endBreak: "End break",
  more: "+5 min",
  minimise: "Put away",
} as const;
