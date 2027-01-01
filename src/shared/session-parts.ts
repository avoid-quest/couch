import { Predicate } from "effect";

import type { Output, ServerMessage, SessionState } from "./protocol";

const sessionParts = ["couch", "queue", "playback", "outputs"] as const;
export type SessionPart = (typeof sessionParts)[number];

const entryEnd = "},";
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
    .flatMap((part) =>
      typeof part === "string" ? part : pieces.slice(part[0], part[0] + part[1])
    )
    .join(entryEnd);
}

const isMessage = (value: unknown): value is ServerMessage =>
  Predicate.isObject(value) && typeof value.type === "string";
function parseMessage(text: string): ServerMessage {
  const value: unknown = JSON.parse(text);
  if (!isMessage(value)) throw new Error("Couch sent something unknown.");
  return value;
}

export function createMessageReader() {
  const texts = new Map<string, string>();
  return (received: string): ServerMessage => {
    let text = received;
    let message = parseMessage(text);
    if (message.type === "edit") {
      const before = texts.get(message.part);
      if (before === undefined)
        throw new Error(`Couch changed ${message.part} before it sent it.`);
      text = applyEdit(before, message.edit);
      message = parseMessage(text);
    }
    if (sessionParts.some((part) => part === message.type))
      texts.set(message.type, text);
    return message;
  };
}

export function createSessionParts() {
  let couch: Extract<ServerMessage, { type: "couch" }>["couch"] | undefined;
  let queue: SessionState["queue"] = [];
  let playback:
    | (Extract<ServerMessage, { type: "playback" }>["playback"] &
        Pick<SessionState, "queue">)
    | undefined;
  let outputs: Output[] | undefined;
  return (message: ServerMessage): SessionState | null => {
    if (message.type === "couch") couch = message.couch;
    else if (message.type === "playback")
      playback = { ...message.playback, queue };
    else if (message.type === "outputs") outputs = message.outputs;
    else {
      if (message.type === "queue") queue = message.queue;
      if (
        message.type === "clock" &&
        playback?.player.playbackId === message.playbackId
      )
        playback = {
          ...playback,
          player: {
            ...playback.player,
            position: message.position,
            duration: message.duration,
          },
          positionAt: message.at,
        };
      return null;
    }
    return couch && playback && outputs
      ? { ...playback, ...couch, outputs }
      : null;
  };
}
