import { createNowPlayingHold } from "@avoid.quest/media/playback";

let silent: HTMLAudioElement | undefined;
const nowPlaying = createNowPlayingHold({
  createElement: () => (silent = new Audio()),
});
export type Hold = "playing" | "paused" | null;

const waitsMs = 10 * 60_000;
let held: Hold = null,
  shown: Hold = null,
  isQuiet = true,
  hearsLive = false,
  waiting: ReturnType<typeof setTimeout> | undefined,
  usual: number | undefined,
  isListening = false;

const droppedMs = 1000;
function lookedAt() {
  if (
    document.visibilityState !== "visible" ||
    !hearsLive ||
    isQuiet ||
    !silent?.paused
  )
    return;
  nowPlaying.start();
  setTimeout(() => {
    const { mediaSession } = navigator;
    if (!mediaSession || silent?.paused) return;
    const { metadata } = mediaSession;
    mediaSession.metadata = null;
    mediaSession.metadata = metadata;
  }, droppedMs);
}

function follow() {
  const hold = hearsLive ? "playing" : shown;
  if (hold !== held) {
    held = hold;
    if (hold === "playing") nowPlaying.start();
    else if (hold === "paused") nowPlaying.pause();
    else nowPlaying.stop();
  }
  if (silent && !isListening) {
    isListening = true;
    document.addEventListener("visibilitychange", lookedAt);
  }
  usual ??= silent?.volume;
  if (silent && usual !== undefined)
    silent.volume = hearsLive && !isQuiet ? 1 : usual;
}

export function playAgain() {
  if (held === "playing") nowPlaying.start();
}

export function holdNowPlaying(
  hold: Hold | undefined,
  quiet: boolean | undefined
) {
  if (hold !== undefined) shown = hold;
  else if (!hearsLive) held = null;
  isQuiet = quiet ?? isQuiet;
  follow();
}

export function hearLive(is: boolean) {
  clearTimeout(waiting);
  waiting = undefined;
  hearsLive = is;
  follow();
}

export function loseLive() {
  waiting ??= setTimeout(hearLive, waitsMs, false);
}
