import { Predicate } from "effect";

import type { PlaybackClock } from "../../shared/protocol";
import type { ClientSessionState, Credentials } from "./session";

export const sameCredentials = (a: Credentials | null, b: Credentials | null) =>
  a?.origin === b?.origin &&
  a?.token === b?.token &&
  a?.installationId === b?.installationId;

const ignoredSessionFields = new Set(["versions", "positionAt"]);

function sameValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length)
      return false;
    for (let i = 0; i < a.length; i++) if (!sameValue(a[i], b[i])) return false;
    return true;
  }
  // oxlint-disable-next-line no-use-before-define -- The two call each other.
  if (Predicate.isObject(a) && Predicate.isObject(b)) return sameRecord(a, b);
  return false;
}

function sameRecord(
  a: Record<string, unknown>,
  b: Record<string, unknown>,
  skip?: ReadonlySet<string>
): boolean {
  let aCount = 0;
  for (const key in a) {
    if (!Object.hasOwn(a, key) || skip?.has(key)) continue;
    aCount++;
    if (!Object.hasOwn(b, key) || !sameValue(a[key], b[key])) return false;
  }
  let bCount = 0;
  for (const key in b) {
    if (!Object.hasOwn(b, key) || skip?.has(key)) continue;
    bCount++;
  }
  return aCount === bCount;
}

export function sameSessionState(
  previous: ClientSessionState | null,
  next: ClientSessionState
): boolean {
  if (!previous) return false;
  return (
    Predicate.isObject(previous) &&
    Predicate.isObject(next) &&
    sameRecord(previous, next, ignoredSessionFields)
  );
}

export const sameClock = (a: PlaybackClock, b: PlaybackClock) =>
  a.playbackId === b.playbackId &&
  a.position === b.position &&
  a.duration === b.duration &&
  a.at === b.at &&
  a.rate === b.rate;
