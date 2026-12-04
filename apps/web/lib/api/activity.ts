/**
 * This tab's API request activity, so background reads can wait until a page's
 * own reads have finished.
 *
 * Each Cloud Run API instance serves one request at a time and only a few stay
 * warm, so a page's first load keeps at most two reads in flight (IPLF-063B,
 * tests/e2e/support/review-page-reads.ts). A background read that joins that
 * burst makes the page wait for a cold instance; one that waits for quiet does not.
 *
 * Waiting uses timers only, never wall-clock arithmetic, so a clock change
 * cannot stretch or collapse the quiet window.
 */
type Waiter = {
  quietMs: number;
  timer: ReturnType<typeof setTimeout> | undefined;
  settle: (quiet: boolean) => void;
};

let inFlight = 0;
const waiters = new Set<Waiter>();

function arm(waiter: Waiter): void {
  clearTimeout(waiter.timer);
  waiter.timer = setTimeout(() => waiter.settle(true), waiter.quietMs);
}

export async function trackApiRequest<T>(work: () => Promise<T>): Promise<T> {
  inFlight += 1;
  for (const waiter of waiters) {
    clearTimeout(waiter.timer);
    waiter.timer = undefined;
  }
  try {
    return await work();
  } finally {
    inFlight -= 1;
    if (inFlight === 0) waiters.forEach(arm);
  }
}

/**
 * Resolve true once no API request has been in flight for `quietMs`, counted
 * from this call or from the last request to finish, whichever is later.
 * Resolve false if `signal` aborts first.
 */
export function whenApiQuiet(quietMs: number, signal: AbortSignal): Promise<boolean> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve(false);
      return;
    }
    const onAbort = () => waiter.settle(false);
    const waiter: Waiter = {
      quietMs,
      timer: undefined,
      settle: (quiet) => {
        clearTimeout(waiter.timer);
        waiters.delete(waiter);
        signal.removeEventListener("abort", onAbort);
        resolve(quiet);
      },
    };
    signal.addEventListener("abort", onAbort, { once: true });
    waiters.add(waiter);
    if (inFlight === 0) arm(waiter);
  });
}
