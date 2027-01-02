import { Predicate } from "effect";

import type { LiveRelay } from "../shared/live-relay";
import { oneOf } from "../shared/one-of";
import { isPlayOn, isPlayOutput, type PlayOutput } from "../shared/play-on";
import type {
  PlaybackActor,
  ProfilePlaybackPreferences,
  QueueEntry,
} from "../shared/protocol";
import type { PrivateChannel } from "./iptv-feeds";

export function savedJson(text: string | null | undefined): unknown {
  try {
    return JSON.parse(text ?? "null");
  } catch {
    return null;
  }
}

const isEntry = (value: unknown): value is QueueEntry =>
  Predicate.isObject(value) &&
  typeof value.id === "string" &&
  typeof value.title === "string" &&
  typeof value.source === "string";

export function savedEntry(text: string): QueueEntry | null {
  const value = savedJson(text);
  return isEntry(value) ? value : null;
}

export const entriesIn = (value: unknown): QueueEntry[] =>
  Array.isArray(value) ? value.filter(isEntry) : [];

export function savedEntries(text: string): QueueEntry[] | null {
  const value = savedJson(text);
  if (!Array.isArray(value)) return null;
  const entries = value.filter(isEntry);
  return value.length && !entries.length ? null : entries;
}

export const isActor = (value: unknown): value is PlaybackActor =>
  Predicate.isObject(value) &&
  typeof value.deviceId === "string" &&
  typeof value.name === "string";

const isLiveRelay = (value: unknown): value is LiveRelay =>
  Predicate.isObject(value) &&
  typeof value.urls === "string" &&
  typeof value.username === "string" &&
  typeof value.credential === "string";

export function savedRelay(text: string | null): LiveRelay | null {
  const value = savedJson(text);
  return isLiveRelay(value) ? value : null;
}

const isSubtitleChoice = oneOf(["auto", "off"]);
const isSpeed = (value: unknown): value is number =>
  typeof value === "number" && value >= 0.25 && value <= 4;

export function savedPreferences(
  text: string
): Partial<ProfilePlaybackPreferences> {
  const value = savedJson(text);
  if (!Predicate.isObject(value)) return {};
  const { audioLanguage, subtitleLanguage, subtitles, speed, autoplay } = value;
  return {
    ...(typeof audioLanguage === "string" ? { audioLanguage } : {}),
    ...(typeof subtitleLanguage === "string" ? { subtitleLanguage } : {}),
    ...(isSubtitleChoice(subtitles) ? { subtitles } : {}),
    ...(isSpeed(speed) ? { speed } : {}),
    ...(typeof autoplay === "boolean" ? { autoplay } : {}),
  };
}

export function savedOutputs(text: string): PlayOutput[] {
  const value = savedJson(text);
  const outputs = Array.isArray(value) ? value.filter(isPlayOutput) : [];
  return isPlayOn(outputs) ? outputs : [];
}

const isChannel = (value: unknown): value is PrivateChannel =>
  Predicate.isObject(value) &&
  [
    value.id,
    value.sourceId,
    value.tvgId,
    value.name,
    value.group,
    value.streamUrl,
  ].every((field) => typeof field === "string") &&
  typeof value.hasLogo === "boolean" &&
  (value.logoUrl === null || typeof value.logoUrl === "string");
export function savedChannel(text: string): PrivateChannel | null {
  const value = savedJson(text);
  return isChannel(value) ? value : null;
}
