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
    silent(giveUp: () => void) {
      retire = giveUp;
    },
    back() {
      retire = undefined;
    },
    waiting() {
      if (timer !== undefined) run();
    },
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
