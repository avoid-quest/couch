import type { SessionState } from "../shared/protocol";
import { errorText } from "./error-text";
import { logWarning } from "./log";

const brief = 6_000,
  decision = 10_000;

type Kind =
  | "failed"
  | "undo"
  | "notice"
  | "loading"
  | "tap-to-hear"
  | "sharing";
export type Line = {
  id: number;
  kind: Kind;
  text: string;
  detail?: string;
  action?: { label: string; run: () => void };
  stands?: (state: SessionState) => boolean;
};

const listeners = new Set<() => void>();
let ids = 0;
let passing: Line | undefined;
let waiting: Line[] = [];
let tap: Line | undefined;
export const currentLine = () => tap ?? passing ?? waiting.at(-1);

const holds = new Set<string>();
let timer: ReturnType<typeof setTimeout> | undefined;
let left = 0;
let startedAt = 0;
const tell = () => {
  for (const listener of listeners) listener();
};
let end: ReturnType<typeof setTimeout> | undefined;
const pause = () => {
  if (timer === undefined) return;
  clearTimeout(timer);
  timer = undefined;
  left -= performance.now() - startedAt;
};
export function close() {
  pause();
  clearTimeout(end);
  if (passing) passing = undefined;
  else waiting = waiting.slice(0, -1);
  tell();
}
const resume = () => {
  startedAt = performance.now();
  timer = setTimeout(close, left);
};
export function hold(
  reason: "pointer" | "focus" | "background" | "tap",
  on: boolean
) {
  if (on) holds.add(reason);
  else holds.delete(reason);
  if (holds.size) pause();
  else if (passing && timer === undefined) resume();
}
const toBackground = () => hold("background", document.hidden);
export const onLine = (listener: () => void) => {
  if (!listeners.size)
    document.addEventListener("visibilitychange", toBackground);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (!listeners.size)
      document.removeEventListener("visibilitychange", toBackground);
  };
};

function show(line: Omit<Line, "id">, lasts = brief, until?: number) {
  pause();
  clearTimeout(end);
  passing = { ...line, id: ++ids };
  left = lasts;
  if (until !== undefined) end = setTimeout(close, until - Date.now());
  if (!holds.size) resume();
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

export const isInNotice = (target: EventTarget | null) =>
  target instanceof Element && !!target.closest("[data-notice]");

export function endUndo(state: SessionState) {
  if (passing?.stands && !passing.stands(state)) dismiss(passing.kind);
}

const sentence = (why: string) => {
  if (/[.!?]$/u.test(why)) return why;
  logWarning(why);
  return undefined;
};
export const failed = (
  text: string,
  reason?: unknown,
  { retry }: { retry?: () => void } = {}
) =>
  show(
    {
      kind: "failed",
      text: text.replace(/\.$/u, ""),
      detail:
        retry || reason === undefined ? undefined : sentence(errorText(reason)),
      action: retry && { label: "Try again", run: retry },
    },
    decision
  );

export type UndoLimits = Pick<Line, "stands"> & {
  until?: number;
  repeats?: boolean;
};
export const undoable = (
  text: string,
  undo: () => void,
  { stands, until }: UndoLimits = {}
) =>
  show(
    {
      kind: "undo",
      text,
      action: { label: "Undo", run: undo },
      stands,
    },
    brief,
    until
  );

export const notice = (text: string, detail?: string) =>
  show({ kind: "notice", text, detail });
export const loading = () => {
  const line: Line = { id: ++ids, kind: "loading", text: "Loading…" };
  waiting = [...waiting, line];
  tell();
  return () => {
    waiting = waiting.filter((other) => other !== line);
    tell();
  };
};
export const stillSharing = (stop: () => void, live = false) =>
  show({
    kind: "sharing",
    text: live
      ? "Still sharing, nobody listens"
      : "Still sharing, on no screens",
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
