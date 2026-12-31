import type { CoverSizes } from "../shared/media";
import type { SessionState } from "../shared/protocol";
import { errorText } from "./error-text";

// What Couch says when something happened that one can't see, can be undone, or failed (docs/design.md, Messages): one
// line at a time, a new one replacing the last. NoticeLine draws it in the bar, or alone where there is none.
const brief = 6_000,
  // What failed waits longer: somebody has to read it and decide.
  decision = 20_000;

type Kind =
  | "failed"
  | "undo"
  | "queued"
  | "playing-on"
  | "notice"
  | "loading"
  | "tap-to-hear"
  | "sharing";
/** What a line is about: its title comes second and cut, its picture in front. */
export type About = {
  title: string;
  thumbnail?: string;
  images?: CoverSizes;
  /** It is about more than one thing, so no picture stands for it. */
  several?: boolean;
};
/** A station has a name and a logo where other things have a title and a picture. */
export const aboutStation = ({ name, logoUrl }: { name: string; logoUrl?: string }): About => ({
  title: name,
  thumbnail: logoUrl,
});
export type Line = {
  id: number;
  kind: Kind;
  /** What happened: "Removed from Continue". */
  text: string;
  /** Its title; of what failed, why. */
  detail?: string;
  about?: About;
  action?: { label: string; run: () => void };
  /** Whether its Undo can still be done, as Couch is now; without it nothing here can end it early. */
  stands?: (state: SessionState) => boolean;
};

const listeners = new Set<() => void>();
let ids = 0;
let passing: Line | undefined;
/** Lists that load: they have no end of their own, and are back once a passing line is gone. */
let waiting: Line[] = [];
/** Until somebody taps, this device is silent: nothing covers that, and nothing but the tap ends it. */
let tap: Line | undefined;
export const currentLine = () => tap ?? passing ?? waiting.at(-1);
const toBackground = () => hold("background", document.hidden);
export const onLine = (listener: () => void) => {
  if (!listeners.size) document.addEventListener("visibilitychange", toBackground);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (!listeners.size) document.removeEventListener("visibilitychange", toBackground);
  };
};
const tell = () => listeners.forEach((listener) => listener());

// Nothing leaves while somebody points at it, is on its button, has the page in the background, or can't see it for the tap.
const holds = new Set<string>();
let timer: ReturnType<typeof setTimeout> | undefined;
let end: ReturnType<typeof setTimeout> | undefined;
let left = 0;
let startedAt = 0;
const resume = () => {
  startedAt = performance.now();
  timer = setTimeout(close, left);
};
const pause = () => {
  if (timer === undefined) return;
  clearTimeout(timer);
  timer = undefined;
  left -= performance.now() - startedAt;
};
export function hold(reason: "pointer" | "focus" | "background" | "tap", on: boolean) {
  if (on) holds.add(reason);
  else holds.delete(reason);
  if (holds.size) pause();
  else if (passing && timer === undefined) resume();
}

/** `until` is when it is over at the latest (`Date.now()`), also under a pointer: by then its button does nothing. */
function show(line: Omit<Line, "id">, lasts = brief, until?: number) {
  pause();
  clearTimeout(end);
  passing = { ...line, id: ++ids };
  left = lasts;
  if (until !== undefined) end = setTimeout(close, until - Date.now());
  if (!holds.size) resume();
  tell();
}
/** Takes the line away. */
export function close() {
  pause();
  clearTimeout(end);
  if (passing) passing = undefined;
  else waiting = waiting.slice(0, -1);
  tell();
}
export function dismiss(kind: Kind) {
  if (tap?.kind === kind) {
    tap = undefined;
    hold("tap", false);
  }
  if (passing?.kind === kind) {
    pause();
    clearTimeout(end);
    passing = undefined;
  }
  tell();
}
export function dismissAll() {
  pause();
  clearTimeout(end);
  passing = undefined;
  waiting = [];
  dismiss("tap-to-hear");
  tell();
}

/** Whether this is the line, or in it. */
export const isInNotice = (target: EventTarget | null) =>
  target instanceof Element && !!target.closest("[data-notice]");

let playingOnDevice: string | undefined;
/** The page controls another device or item: "Playing on" is about the one before, unless it named this one. */
export function dismissPlaybackFeedback(controlling?: string) {
  // A command can finish before its snapshot. Its destination confirmation is still current there.
  if (playingOnDevice !== controlling) dismiss("playing-on");
}
/** An Undo goes once it can't be done any more, and not because the page looks elsewhere. */
export function endUndo(state: SessionState) {
  if (passing?.stands && !passing.stands(state)) dismiss(passing.kind);
}

// Couch's sentences end like one. A library's cause ("audio context closed") doesn't, and helps nobody here.
const sentence = (why: string) => {
  if (/[.!?]$/.test(why)) return why;
  console.warn(why);
  return undefined;
};
/** "Couldn't save", then why in plain words, and Try again wherever the action can simply be repeated. */
export const failed = (
  text: string,
  reason?: unknown,
  { about, retry }: { about?: About; retry?: () => void } = {},
) =>
  show(
    {
      kind: "failed",
      text: text.replace(/\.$/, ""),
      detail: reason === undefined ? about?.title : sentence(errorText(reason)),
      about,
      action: retry && { label: "Try again", run: retry },
    },
    decision,
  );

export type UndoLimits = Pick<Line, "stands"> & {
  until?: number;
  /** Whether a second time does no harm, as it names what it takes back, so that Try again can stand beside it. */
  repeats?: boolean;
};
export const undoable = (
  text: string,
  undo: () => void,
  about?: About,
  { stands, until }: UndoLimits = {},
) =>
  show(
    {
      kind: "undo",
      text,
      detail: about?.title,
      about,
      action: { label: "Undo", run: undo },
      stands,
    },
    brief,
    until,
  );

export const queued = (about?: About, undo?: () => void, stands?: Line["stands"]) =>
  show({
    kind: "queued",
    text: "Added to Up next",
    detail: about?.title,
    about,
    action: undo && { label: "Undo", run: undo },
    stands,
  });
export const playingOn = (name: string, deviceId: string) => {
  playingOnDevice = deviceId;
  show({ kind: "playing-on", text: `Playing on ${name}` });
};
export const notice = (text: string, detail?: string) => show({ kind: "notice", text, detail });
/** A press whose answer takes a while, such as a long list loading: it stays until the function this returns. */
export const loading = (title: string) => {
  const line: Line = { id: ++ids, kind: "loading", text: "Loading…", detail: title };
  waiting = [...waiting, line];
  tell();
  return () => {
    waiting = waiting.filter((other) => other !== line);
    tell();
  };
};
/**
 * Once the last device stops watching, the capture still runs: say so once, with Stop sharing. Like every sharing
 * control it stays this device's own (NoticeLine).
 */
export const stillSharing = (title: string, stop: () => void, live = false) =>
  show({
    kind: "sharing",
    text: live ? "Still sharing, nobody listens" : "Still sharing, on no screens",
    detail: title,
    action: { label: "Stop sharing", run: stop },
  });
export const waitingForTap = (hear: () => void) => {
  tap = {
    id: ++ids,
    kind: "tap-to-hear",
    text: "Sound is waiting for a tap",
    action: { label: "Tap to hear", run: hear },
  };
  hold("tap", true);
  tell();
};
