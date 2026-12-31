/** How long Core can still undo a Stop or a removal from Up next. */
export const undoMs = 10_000;
/**
 * The same for what was taken out of Continue or Saved: long enough for a page that heard no answer to ask again, and
 * then to undo it.
 */
export const savedUndoMs = 60_000;
export const TOO_LATE = "It's too late to undo this.";
