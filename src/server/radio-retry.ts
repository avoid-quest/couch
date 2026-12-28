import type { PlayerState, RadioRetry } from "../shared/protocol";

const delays = [1000, 2000, 4000];
// A station that has played is there again once the connection is: that's waited for, a minute long.
const playedDelays = [...delays, ...Array<number>(14).fill(4000)];

// Short-lived connections share a budget. Only sustained, observed playback earns a new one.
export function createRadioRetry(now = Date.now) {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let attempt = 0;
  let hasPlayed = false;
  let advancing: { since: number; position: number; start: number; speed: number } | null = null;
  const clear = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    advancing = null;
  };
  return {
    cancel(isSameStation = false) {
      clear();
      attempt = 0;
      hasPlayed &&= isSameStation;
    },
    schedule(reconnect: () => void): RadioRetry {
      clear();
      const { length: maximum, [attempt]: delay } = hasPlayed ? playedDelays : delays;
      if (delay === undefined) return { attempt, maximum, retryAt: null };
      attempt++;
      timer = setTimeout(() => {
        timer = null;
        reconnect();
      }, delay);
      return { attempt, maximum, retryAt: now() + delay };
    },
    observe(player: PlayerState) {
      if (player.status !== "playing" || !Number.isFinite(player.position)) {
        advancing = null;
        return;
      }
      hasPlayed = true;
      const speed = player.speed ?? 1;
      if (!advancing || player.position <= advancing.position || speed !== advancing.speed)
        advancing = { since: now(), position: player.position, start: player.position, speed };
      else advancing.position = player.position;
      if (now() - advancing.since >= 30_000 && player.position - advancing.start >= 30 * speed)
        attempt = 0;
    },
  };
}
