import type { Action } from "../../shared/protocol";

export const replyDeadline = (action: Action) =>
  (action.type === "enqueueProvider" && action.shape === "playlist") ||
  action.type === "videoQuality" ||
  action.type === "solo" ||
  action.type === "arrange" ||
  (action.type === "pause" && !action.paused)
    ? 35_000
    : 8_000;
