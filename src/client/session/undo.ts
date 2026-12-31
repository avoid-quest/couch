import type { Action, QueueEntry, SessionState } from "../../shared/protocol";
import type { About } from "../toasts";

type Resume = {
  entryId: string;
  playbackId: string | null;
  position: number;
  paused: boolean;
  seekable: boolean;
} | null;

export type UndoPlan =
  | {
      text: string;
      about?: About;
      stoppedId: string;
      expectedQueueIds: string[];
      removed?: never;
      resume?: never;
    }
  | {
      text: string;
      about?: About;
      expectedCurrent: string | null;
      expectedQueueIds: string[];
      resume: Resume;
      removed: { entryIds: string[]; token: string; beforeEntryId: string | null };
    };

function resume(state: SessionState): Resume {
  return state.currentEntryId && ["loading", "playing", "paused"].includes(state.player.status)
    ? {
        entryId: state.currentEntryId,
        playbackId: state.player.playbackId,
        position: state.player.position,
        paused: state.player.status === "paused",
        seekable: state.player.seekable,
      }
    : null;
}

export function undoPlan(
  action: Action,
  before: SessionState,
  after: SessionState,
): UndoPlan | null {
  if (action.type === "stop") {
    const stoppedId = resume(before)?.playbackId;
    return stoppedId && (!action.playbackId || action.playbackId === stoppedId)
      ? {
          text: "Stopped",
          about: before.queue.find((entry) => entry.id === before.currentEntryId),
          stoppedId,
          expectedQueueIds: ids(before),
        }
      : null;
  }
  if (action.type === "remove") {
    const index = before.queue.findIndex((entry) => entry.id === action.entryId);
    if (
      index < 0 ||
      after.queue.some((entry) => entry.id === action.entryId) ||
      after.queueRemoval?.entryId !== action.entryId
    )
      return null;
    return {
      text: "Removed from Up next",
      about: before.queue[index],
      expectedCurrent: before.currentEntryId === action.entryId ? null : before.currentEntryId,
      expectedQueueIds: after.queue.map((entry) => entry.id),
      resume: before.currentEntryId === action.entryId ? resume(before) : null,
      removed: {
        entryIds: [action.entryId],
        token: after.queueRemoval.token,
        beforeEntryId: before.queue[index + 1]?.id ?? null,
      },
    };
  }
  if (action.type === "clearUpNext") {
    const kept = new Set(after.queue.map((entry) => entry.id));
    const cleared = before.queue.filter((entry) => !kept.has(entry.id)).map((entry) => entry.id);
    if (!cleared.length || !after.queueRemoval || after.queueRemoval.entryId !== cleared[0])
      return null;
    return {
      text: "Cleared Up next",
      expectedCurrent: before.currentEntryId,
      expectedQueueIds: after.queue.map((entry) => entry.id),
      resume: null,
      removed: { entryIds: cleared, token: after.queueRemoval.token, beforeEntryId: null },
    };
  }
  return null;
}

/**
 * What is left after something was removed. Once that emptied Up next, the page may show another Playback already, and only
 * Core's answer (`removal`) says how to bring it back. What played would play again there, which only a page on it does.
 */
export const emptied = (
  before: SessionState,
  after: SessionState,
  removal: SessionState["queueRemoval"],
): SessionState =>
  removal && after.playback !== before.playback && !resume(before)
    ? { ...before, queue: [], queueRemoval: removal }
    : after;

/** Whether it can still be done, whatever this page looks at: Core knows what it is about by itself. */
export function undoStands(plan: UndoPlan, playbackId: string | null | undefined) {
  return (state: SessionState) => {
    const playback = state.playbacks?.find(({ id }) => id === playbackId);
    if (!playback) return false;
    const isShown = state.playback === playbackId;
    // Without a device of its own it plays again only where the page still looks at it. Core lets nobody undo a Stop once
    // Up next is another.
    if ("stoppedId" in plan)
      return (
        !playback.running &&
        (isShown
          ? same(ids(state), plan.expectedQueueIds)
          : !!playback.outputs.length || !!playback.held)
      );
    // Putting back what played plays it again, which this page does step by step.
    if (!isShown) return !plan.resume;
    return (
      plan.expectedQueueIds.every((id, index) => state.queue[index]?.id === id) &&
      (!plan.resume || state.currentEntryId === plan.expectedCurrent)
    );
  };
}

/** Whether a device that stopped alone can still come back: what it left goes on, and it plays nothing else by now. */
export const leftStands = (playbackId: string | null | undefined, deviceId: string) => {
  // Core's answer can come before the state in which it is out.
  let isOut = false;
  return (state: SessionState) => {
    const isIn = !!state.playbacks?.some(({ outputs }) =>
      outputs.some((output) => output.deviceId === deviceId),
    );
    isOut ||= !isIn;
    if (!isOut) return true;
    const left = state.playbacks?.find(({ id }) => id === playbackId);
    return !isIn && !!left && left.status !== "idle";
  };
};

/**
 * What this tab just queued, of the Up next in view `now`: that may be another one than before, which the window went to
 * with its Queue. `known` is every entry the tab has seen so far, since that Up next may hold older ones of its own.
 */
export const justQueued = (
  before: SessionState,
  now: SessionState,
  known: ReadonlySet<string>,
  isOwn: (by: NonNullable<QueueEntry["addedBy"]>) => boolean,
) => {
  const isSame =
    now.controlling === before.controlling &&
    (!before.playback || now.playback === before.playback);
  return now.queue.filter(
    ({ id, addedBy }) =>
      !known.has(id) &&
      !before.queue.some((entry) => entry.id === id) &&
      (addedBy ? isOwn(addedBy) : isSame),
  );
};

/** Whether something that was queued still waits to be taken back. */
export const queuedStands =
  (entryIds: string[], playbackId: string | null | undefined) => (state: SessionState) => {
    if (state.playback !== playbackId)
      return !!state.playbacks?.some(({ id }) => id === playbackId);
    const cursor = state.queue.findIndex(
      ({ id }) => id === (state.currentEntryId ?? state.queueCursorEntryId),
    );
    return state.queue.slice(cursor + 1).some(({ id }) => entryIds.includes(id));
  };

const ids = (state: SessionState) => state.queue.map((entry) => entry.id);
const same = (a: string[], b: string[]) =>
  a.length === b.length && a.every((id, index) => id === b[index]);
const changed = () => new Error("Up next changed meanwhile.");
function assertCurrent(current: () => SessionState | null, expected: SessionState) {
  const state = current();
  if (
    !state ||
    state.currentEntryId !== expected.currentEntryId ||
    !same(ids(state), ids(expected))
  )
    throw changed();
}

async function observe(
  current: () => SessionState | null,
  beforeQueue: string[],
  beforeCurrent: string | null,
  expectedQueue: string[],
  expectedCurrent: string | null,
) {
  const deadline = Date.now() + 3_000;
  while (Date.now() < deadline) {
    const state = current();
    if (!state) throw changed();
    if (same(ids(state), expectedQueue) && state.currentEntryId === expectedCurrent) return state;
    if (!same(ids(state), beforeQueue) || state.currentEntryId !== beforeCurrent) throw changed();
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error("Couldn't bring all of it back.");
}

function reorderedForPlay(state: SessionState, entryId: string) {
  const queue = ids(state);
  const index = queue.indexOf(entryId);
  const cursor = queue.indexOf(state.currentEntryId ?? state.queueCursorEntryId ?? "");
  if (index < 0) throw changed();
  return index > cursor + 1
    ? [
        ...queue.slice(0, cursor + 1),
        entryId,
        ...queue.slice(cursor + 1).filter((id) => id !== entryId),
      ]
    : queue;
}

export async function applyUndo(
  plan: UndoPlan,
  command: (action: Action) => Promise<unknown>,
  current: () => SessionState | null,
) {
  if ("stoppedId" in plan) return command({ type: "undoStop", stoppedId: plan.stoppedId });
  if (!plan.resume) return command({ type: "restoreRemoved", token: plan.removed.token });
  let state = current();
  if (
    !state ||
    state.currentEntryId !== plan.expectedCurrent ||
    !same(ids(state), plan.expectedQueueIds)
  )
    throw changed();
  const prior = ids(state);
  if (plan.removed.entryIds.some((id) => prior.includes(id))) throw changed();
  const restored = [...prior];
  const before = plan.removed.beforeEntryId
    ? restored.indexOf(plan.removed.beforeEntryId)
    : restored.length;
  if (before < 0) throw changed();
  restored.splice(before, 0, ...plan.removed.entryIds);
  assertCurrent(current, state);
  await command({ type: "restoreRemoved", token: plan.removed.token });
  state = await observe(current, prior, state.currentEntryId, restored, state.currentEntryId);
  if (plan.resume) {
    const nextQueue = reorderedForPlay(state, plan.resume.entryId);
    const priorQueue = ids(state);
    const priorCurrent = state.currentEntryId;
    assertCurrent(current, state);
    await command({ type: "play", entryId: plan.resume.entryId });
    state = await observe(current, priorQueue, priorCurrent, nextQueue, plan.resume.entryId);
    if ((plan.resume.seekable && plan.resume.position > 1) || plan.resume.paused) {
      const deadline = Date.now() + 10_000;
      let player = current()?.player;
      while (
        Date.now() < deadline &&
        (!player?.playbackId ||
          player.playbackId === plan.resume.playbackId ||
          !["playing", "paused"].includes(player.status))
      ) {
        assertCurrent(current, state);
        await new Promise((resolve) => setTimeout(resolve, 100));
        player = current()?.player;
      }
      if (
        player?.playbackId &&
        player.playbackId !== plan.resume.playbackId &&
        ["playing", "paused"].includes(player.status)
      ) {
        assertCurrent(current, state);
        if (plan.resume.seekable && plan.resume.position > 1) {
          if (!player.seekable) throw new Error("Couldn't bring all of it back.");
          await command({
            type: "seek",
            playbackId: player.playbackId,
            position: plan.resume.position,
          });
        }
        if (plan.resume.paused && player.status !== "paused")
          await command({ type: "pause", playbackId: player.playbackId, paused: true });
      } else throw new Error("Couldn't bring all of it back.");
    }
  }
}
