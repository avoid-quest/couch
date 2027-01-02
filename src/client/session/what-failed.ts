import { ALREADY_QUEUED } from "../../shared/play-on";
import type { Action, SessionState } from "../../shared/protocol";
import { TOO_LATE } from "../../shared/undo";
import { failed } from "../toasts";

// @effect-diagnostics-next-line extendsNativeError:off -- thrown and caught outside the Effect failure channel
export class UnansweredError extends Error {
  override name = "UnansweredError";
}

export const wasAnswered = (reason: unknown) =>
  !(
    reason instanceof UnansweredError ||
    reason instanceof TypeError ||
    reason instanceof DOMException
  );

// oxlint-disable-next-line complexity -- A plain list: the words for each thing that somebody asked for.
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
  | Pick<
      SessionState,
      "queue" | "currentEntryId" | "player" | "playback" | "playbacks"
    >
  | null
  | undefined;

function isStillNamed(action: Action, state: Seen) {
  const named = "playbackId" in action ? action.playbackId : undefined;
  return (
    !named ||
    state?.player.playbackId === named ||
    !!state?.playbacks?.some(
      ({ id, playing }) => id === named || playing === named
    )
  );
}

export function sameItem(action: Action, state: Seen): Action {
  switch (action.type) {
    case "pause":
    case "seek":
    case "next":
    case "stop": {
      const playing = state?.playbacks?.find(
        ({ id }) => id === action.playbackId
      )?.playing;
      return playing ? { ...action, playbackId: playing } : action;
    }
    default:
      return action;
  }
}

// oxlint-disable-next-line complexity -- A plain list: what may be asked for twice when no answer came.
export function canRepeat(action: Action, reason: unknown, state: Seen) {
  if (!isStillNamed(action, state)) return false;
  if (wasAnswered(reason)) return true;
  switch (action.type) {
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

export const hadHappened = (reason: unknown) =>
  reason instanceof Error && reason.message === ALREADY_QUEUED;

const isTooLate = (reason: unknown) =>
  reason instanceof Error && reason.message === TOO_LATE;

export function undoPress(
  undo: () => Promise<unknown>,
  isCurrent: () => boolean,
  repeats = false
) {
  const press = () => {
    if (!isCurrent()) return;
    undo().catch((reason: unknown) => {
      if (!isCurrent()) return;
      const retry = repeats && !isTooLate(reason) ? press : undefined;
      failed("Couldn't undo", reason, { retry });
    });
  };
  return press;
}
