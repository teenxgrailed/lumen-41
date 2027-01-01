/*
 * How often the sweeps run. No imports on purpose: the list of periodic jobs
 * is read by the web app too, which must not pull the worker's code in.
 */
export const CALDAV_SYNC_INTERVAL_MS = 15 * 60_000;
export const STALE_FEED_SWEEP_INTERVAL_MS = 30 * 60_000;
export const STALE_TASK_MAPPING_SWEEP_INTERVAL_MS = 30 * 60_000;

/**
 * A task changed this recently may still be being edited: the automatic replan
 * waits this long.
 */
export const EDITING_MS = 2 * 60 * 1_000;
