/** How often a page in sight asks. An answer has as long to come, so silence shows within twice this. */
const EVERY_MS = 5_000;

/**
 * Tells when nothing comes from Core any more, though no connection has closed: a network that died looks like that for
 * minutes. A page out of sight asks nothing, which would keep a sleeping phone's network awake, unless Live does so.
 */
export function connectAlive(options: {
  ask: () => void;
  silent: () => void;
  back: () => void;
  hearsLive: () => boolean;
}) {
  let asked = false;
  let silent = false;
  const timer = setInterval(() => {
    if (document.hidden && !options.hearsLive()) {
      asked = false;
    } else if (!asked) {
      asked = true;
      options.ask();
    } else if (!silent) {
      silent = true;
      options.silent();
    }
  }, EVERY_MS);
  return {
    /** Anything that Core sent. */
    heard() {
      asked = false;
      if (!silent) return;
      silent = false;
      options.back();
    },
    close: () => clearInterval(timer),
  };
}
