/**
 * For a question the flow cannot go on without. Asks again when the request
 * failed: after 1, 2, 4 and then every 8 seconds, and at once when the network
 * is back. Returns a stop function.
 */
export function untilAnswered<T>(
  ask: () => Promise<T>,
  answered: (value: T) => void,
  {
    failed,
    again = () => true,
  }: {
    /** Told about every failed try, counted from 1. */
    failed?: (error: Error, tries: number) => void;
    /** False for a failure that another try cannot change. */
    again?: (error: Error) => boolean;
  } = {}
): () => void {
  let alive = true;
  let tries = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let asking = false;

  const stop = () => {
    alive = false;
    clearTimeout(timer);
    window.removeEventListener("online", run);
  };
  async function run() {
    if (!alive || asking) return;
    clearTimeout(timer);
    asking = true;
    try {
      const value = await ask();
      if (!alive) return;
      stop();
      answered(value);
    } catch (e) {
      if (!alive) return;
      tries += 1;
      const error = e instanceof Error ? e : new Error(String(e));
      failed?.(error, tries);
      if (!again(error)) return stop();
      timer = setTimeout(run, Math.min(8000, 1000 * 2 ** (tries - 1)));
    } finally {
      asking = false;
    }
  }
  window.addEventListener("online", run);
  void run();
  return stop;
}

/** No answer at all (the network), or the server failed: worth asking again. */
export const worthAsking = (error: Error & { status?: number }) =>
  error.status === undefined || error.status >= 500;
