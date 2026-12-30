import { createNowPlayingHold } from "@avoid.quest/media/playback";

// Chromium shows a page in the system's Now Playing (macOS Now Playing, Windows media controls, Linux MPRIS), and
// sends it the media keys, only while one of its media elements holds sound. Synced sound and Live play through Web
// Audio, which leaves Now Playing as soon as it pauses, and a device that only controls plays nothing, so a silent
// element holds the page's place and follows Play and Pause.
// At volume 0, unmuted, the element still counts as media for Now Playing but opens no audio stream, so the
// computer can still sleep while a controller window holds it; without a source it leaves Now Playing.
let silent: HTMLAudioElement | undefined;
const nowPlaying = createNowPlayingHold({
  createElement: () => {
    document.addEventListener("visibilitychange", lookedAt);
    return (silent = new Audio());
  },
});
export type Hold = "playing" | "paused" | null;

// A page without a connection waits this long for Live to go on, so that a phone taken home doesn't stay awake all night.
const waitsMs = 10 * 60_000;
let held: Hold = null,
  // What the page wants for the Playback it shows, and whether this device is muted or at 0, as until it knows.
  shown: Hold = null,
  isQuiet = true,
  // Whether this page hears Live on Android, by Core's last word, whatever it shows.
  hearsLive = false,
  waiting: ReturnType<typeof setTimeout> | undefined,
  usual: number | undefined;

function follow() {
  const hold = hearsLive ? "playing" : shown;
  // Only a change: started again, it would take the sound from another app that plays by now.
  if (hold !== held) {
    held = hold;
    if (hold === "playing") nowPlaying.start();
    else if (hold === "paused") nowPlaying.pause();
    else nowPlaying.stop();
  }
  // On Android Couch turns that element up while Live is heard, so that Chrome doesn't freeze the page: it does a minute
  // and a half after the last sound, and then Live never comes back. Not while it's quiet here, as a page with sound
  // takes it from the person's own music.
  usual ??= silent?.volume;
  if (silent && usual !== undefined) silent.volume = hearsLive && !isQuiet ? 1 : usual;
}

/** A browser that waits for a tap before it plays sound refused this element, too. */
export function playAgain() {
  if (held === "playing") nowPlaying.start();
}

// Another tab with sound pauses the element for good, and takes the notification that keeps the phone awake for Live.
// It starts again once the person looks at Couch, but not while it's quiet here, as above. The other tab pauses then, or
// has just closed, and with that Chrome drops the notification, whose ever it is. Only something new to show brings it
// back, and only after that: Chrome takes half a second for either (MediaSessionHelper, MediaNotificationController).
const droppedMs = 1000;
function lookedAt() {
  if (document.visibilityState !== "visible" || !hearsLive || isQuiet || !silent?.paused) return;
  nowPlaying.start();
  setTimeout(() => {
    const { mediaSession } = navigator;
    if (!mediaSession || silent?.paused) return;
    const { metadata } = mediaSession;
    mediaSession.metadata = null;
    mediaSession.metadata = metadata;
  }, droppedMs);
}

/** For the Playback the page shows. With undefined it stays as it is, but starts again if another app paused it. */
export function holdNowPlaying(hold: Hold | undefined, quiet: boolean | undefined) {
  if (hold !== undefined) shown = hold;
  else if (!hearsLive) held = null;
  isQuiet = quiet ?? isQuiet;
  follow();
}

/** Core's word to a page on Android, on each connection and with each change. */
export function hearLive(is: boolean) {
  clearTimeout(waiting);
  waiting = undefined;
  hearsLive = is;
  follow();
}

/** The connection is gone, and Live's sound with it. The page has to stay awake to get it back. */
export function loseLive() {
  waiting ??= setTimeout(hearLive, waitsMs, false);
}
