const EVERY_MS = 5_000;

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
    heard() {
      asked = false;
      if (!silent) return;
      silent = false;
      options.back();
    },
    close: () => clearInterval(timer),
  };
}
