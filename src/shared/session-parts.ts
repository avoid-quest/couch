import type { Output, ServerMessage, SessionState } from "./protocol";

const sessionParts = ["couch", "queue", "playback", "outputs"] as const;
export type SessionPart = (typeof sessionParts)[number];

// A list's entries end here in a message's text, and most changes touch one entry of a long list.
const entryEnd = "},";
/** A new text in pieces: its own, or how many of the old one's follow from which. */
export type Edit = (string | [from: number, count: number])[];
export function editOf(before: string, after: string): Edit {
  const pieces = before.split(entryEnd),
    indexes = new Map(pieces.map((piece, index) => [piece, index]));
  const edit: Edit = [];
  let kept: [from: number, count: number] | undefined;
  for (const piece of after.split(entryEnd)) {
    if (kept && pieces[kept[0] + kept[1]] === piece) {
      kept[1]++;
      continue;
    }
    const from = indexes.get(piece);
    kept = from === undefined ? undefined : [from, 1];
    edit.push(kept ?? piece);
  }
  return edit;
}
export function applyEdit(before: string, edit: Edit) {
  const pieces = before.split(entryEnd);
  return edit
    .flatMap((part) => (typeof part === "string" ? part : pieces.slice(part[0], part[0] + part[1])))
    .join(entryEnd);
}

/** Reads what Core sends a window. An edit gives the whole part again. */
export function createMessageReader() {
  const texts = new Map<string, string>();
  return (text: string): ServerMessage => {
    let message = JSON.parse(text) as ServerMessage;
    if (message.type === "edit") {
      text = applyEdit(texts.get(message.part)!, message.edit);
      message = JSON.parse(text) as ServerMessage;
    }
    if (sessionParts.some((part) => part === message.type)) texts.set(message.type, text);
    return message;
  };
}

/**
 * Core sends each window parts that change apart: the Couch, the Playback it looks at, and that Playback's
 * queue and outputs. This keeps the latest of each and gives the whole state once all arrived. A queue waits
 * for the Playback that follows it, so no state has the queue of one moment and the current entry of another.
 */
export function createSessionParts() {
  let couch: Extract<ServerMessage, { type: "couch" }>["couch"] | undefined;
  let queue: SessionState["queue"] = [];
  let playback:
    | (Extract<ServerMessage, { type: "playback" }>["playback"] & Pick<SessionState, "queue">)
    | undefined;
  let outputs: Output[] | undefined;
  return (message: ServerMessage): SessionState | null => {
    if (message.type === "couch") couch = message.couch;
    else if (message.type === "playback") playback = { ...message.playback, queue };
    else if (message.type === "outputs") outputs = message.outputs;
    else {
      if (message.type === "queue") queue = message.queue;
      // A clock message moves the Playback's anchor; a later part must not bring back an older one.
      if (message.type === "clock" && playback?.player.playbackId === message.playbackId)
        playback = {
          ...playback,
          player: { ...playback.player, position: message.position, duration: message.duration },
          positionAt: message.at,
        };
      return null;
    }
    return couch && playback && outputs ? { ...playback, ...couch, outputs } : null;
  };
}
