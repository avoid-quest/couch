import type { Action, SessionState } from "../../shared/protocol";
import { failed, type About } from "../toasts";
import { ALREADY_QUEUED } from "../../shared/play-on";
import { TOO_LATE } from "../../shared/undo";

/** Nobody answered a command in time: it may have happened all the same. */
// @effect-diagnostics-next-line extendsNativeError:off -- thrown and caught outside the Effect failure channel
export class Unanswered extends Error {}

/** Whether Core said no, so that nothing happened. Without its answer (also fetch's own errors) nobody knows. */
export const wasAnswered = (reason: unknown) =>
  !(reason instanceof Unanswered || reason instanceof TypeError || reason instanceof DOMException);

/** What a refused or unanswered action was to do, for the line that says so: Core's reason follows it. */
export function whatFailed(action: Action): string {
  switch (action.type) {
    case "play":
    case "next":
      return "Couldn't play";
    case "enqueue":
    case "enqueueProvider":
    case "enqueueRadio":
    case "enqueueWeb":
      return action.playNow ? "Couldn't play" : "Couldn't queue";
    case "playLive":
      return action.playNow === false ? "Couldn't queue" : "Couldn't play";
    case "pause":
      return action.paused ? "Couldn't pause" : "Couldn't play";
    case "stop":
    case "leave":
      return "Couldn't stop";
    case "seek":
      return "Couldn't skip there";
    case "volume":
    case "mute":
      return "Couldn't change the volume";
    case "remove":
    case "clearUpNext":
      return "Couldn't remove";
    case "move":
      return "Couldn't move it";
    case "output":
    case "solo":
    case "arrange":
      return "Couldn't change where it plays";
    case "compressor":
      return "Couldn't change the compressor";
    case "fx":
      return "Couldn't change FX";
    case "savePlaybackDefault":
      return "Couldn't save this for next time";
    case "endLive":
      return "Couldn't stop sharing";
    default:
      return "That didn't work";
  }
}

type Seen =
  | Pick<SessionState, "queue" | "currentEntryId" | "player" | "playback" | "playbacks">
  | null
  | undefined;

/** Whether what the action names is still there to be meant, not whatever plays by now. */
function isStillNamed(action: Action, state: Seen) {
  const named = "playbackId" in action ? action.playbackId : undefined;
  return (
    !named ||
    state?.player.playbackId === named ||
    !!state?.playbacks?.some(({ id, playing }) => id === named || playing === named)
  );
}

/**
 * The action for a second time. A Playback's own id means whatever it plays once the command arrives, so this names the
 * item that was meant: by then another may play there.
 */
export function sameItem(action: Action, state: Seen): Action {
  switch (action.type) {
    case "pause":
    case "seek":
    case "next":
    case "stop": {
      const playing = state?.playbacks?.find(({ id }) => id === action.playbackId)?.playing;
      return playing ? { ...action, playbackId: playing } : action;
    }
    default:
      return action;
  }
}

/**
 * Whether Try again may stand beside what failed: only where a second time is certainly right, or does no harm when the
 * first one happened after all.
 */
export function canRepeat(action: Action, reason: unknown, state: Seen) {
  if (!isStillNamed(action, state)) return false;
  if (wasAnswered(reason)) return true;
  switch (action.type) {
    // These set something, or name what they are about: twice is as good as once. What was queued by its own id is
    // refused the second time.
    case "stop":
    case "pause":
    case "next":
    case "volume":
    case "mute":
    case "speed":
    case "track":
    case "audioDelay":
    case "subtitleDelay":
    case "videoQuality":
    case "compressor":
    case "fx":
    case "output":
    case "solo":
    case "arrange":
    case "inSync":
    case "leave":
    case "remove":
    case "savePlaybackDefault":
    case "playsOn":
    case "enqueue":
    case "enqueueRadio":
    case "enqueueWeb":
      return true;
    case "seek":
      return !action.relative;
    default:
      return false;
  }
}

/** Whether a second time was refused because the first one, which nobody answered, did happen. */
export const hadHappened = (reason: unknown) =>
  reason instanceof Error && reason.message === ALREADY_QUEUED;

/** Whether an Undo was refused for good: Couch doesn't keep it any longer, or it was done already. */
const isTooLate = (reason: unknown) => reason instanceof Error && reason.message === TOO_LATE;

/** The press on Undo. Try again stands beside what failed where the Undo `repeats`: a second time does no harm. */
export function undoPress(
  undo: () => Promise<unknown>,
  isCurrent: () => boolean,
  about?: About,
  repeats = false,
) {
  const press = () => {
    if (!isCurrent()) return;
    undo().catch((reason) => {
      if (!isCurrent()) return;
      const retry = repeats && !isTooLate(reason) ? press : undefined;
      failed("Couldn't undo", reason, { about, retry });
    });
  };
  return press;
}

/** The item an action is about, for the line's picture: its own, or what plays where it is about that. */
export function aboutAction(action: Action, state: Seen): About | undefined {
  const entry = (id: string | null | undefined) => state?.queue.find((item) => item.id === id);
  switch (action.type) {
    case "enqueue":
      return action.entry;
    case "enqueueProvider":
    case "enqueueWeb":
      return action.title ? { title: action.title, thumbnail: action.thumbnail } : undefined;
    case "play":
    case "remove":
    case "move":
      return entry(action.entryId);
    case "pause":
    case "seek":
    case "stop":
    case "volume":
    case "mute":
      return isStillNamed(action, state) &&
        (!("playbackId" in action) || state?.player.playbackId === action.playbackId)
        ? entry(state?.currentEntryId)
        : undefined;
    default:
      return undefined;
  }
}
