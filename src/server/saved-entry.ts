import { Predicate } from "effect";

import type { PlaybackActor, QueueEntry } from "../shared/protocol";

const isEntry = (value: unknown): value is QueueEntry =>
  Predicate.isObject(value) &&
  typeof value.id === "string" &&
  typeof value.title === "string" &&
  typeof value.source === "string";

export function savedEntry(text: string): QueueEntry | null {
  const value: unknown = JSON.parse(text);
  return isEntry(value) ? value : null;
}

export const entriesIn = (value: unknown): QueueEntry[] =>
  Array.isArray(value) ? value.filter(isEntry) : [];

export const savedEntries = (text: string): QueueEntry[] =>
  entriesIn(JSON.parse(text));

export const isActor = (value: unknown): value is PlaybackActor =>
  Predicate.isObject(value) &&
  typeof value.deviceId === "string" &&
  typeof value.name === "string";
