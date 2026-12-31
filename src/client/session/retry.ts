/** Tries again by itself, each time a little later. */
export function createRetry(attempt: () => void) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let failures = 0;
  let retire: (() => void) | undefined;
  const clear = () => {
    clearTimeout(timer);
    timer = undefined;
    retire = undefined;
  };
  const run = () => {
    clear();
    attempt();
  };
  return {
    clear,
    /** Whether it tries for the first time since it last worked. */
    get isFirst() {
      return failures === 0;
    },
    worked() {
      failures = 0;
    },
    later(ms = Math.min(500 * 2 ** failures++, 8_000)) {
      clear();
      timer = setTimeout(run, ms);
    },
    /** The connection says nothing any more, though it never closed. `giveUp` ends it, once somebody asks to try again. */
    silent(giveUp: () => void) {
      retire = giveUp;
    },
    /** It spoke again. */
    back() {
      retire = undefined;
    },
    /** Brings a waiting try forward. One on its way, or a connection that works, is left alone. */
    waiting() {
      if (timer !== undefined) run();
    },
    /** As `waiting`, and in place of a silent connection, which nothing else ends for minutes. */
    now() {
      if (timer === undefined && !retire) return;
      if (retire) {
        failures++;
        retire();
      }
      run();
    },
  };
}
