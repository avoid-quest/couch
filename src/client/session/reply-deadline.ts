import type { Action } from "../../shared/protocol";

// How long a command waits for Core's reply. Core opens the item before it answers these, which it gives 30 s: a list, a
// quality, a move to another device, and Play on a Playback that has none.
export const replyDeadline = (action: Action) =>
  (action.type === "enqueueProvider" && action.shape === "playlist") ||
  action.type === "videoQuality" ||
  action.type === "solo" ||
  action.type === "arrange" ||
  (action.type === "pause" && !action.paused)
    ? 35_000
    : 8_000;
