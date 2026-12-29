// How much later than its capture a Live listener plays follows from how late sound came in the last minute, both
// from Core to it (live-buffer.ts) and from the capture to Core (live-lead.ts). One rule for both, up as well as down.
export const windowSeconds = 60;
// It rises at once and falls only once it's more than this lower, so it doesn't move for nothing.
export const steadyMs = 5;
export const followNeed = (beforeMs: number | undefined, needMs: number) =>
  beforeMs === undefined || needMs > beforeMs || needMs < beforeMs - steadyMs ? needMs : beforeMs;
// Sound that comes this much later than usual isn't waited for: in the room, that much more delay is worse than a gap.
// Without it a connection that broke off for seconds, twice, would hold a listener seconds back.
export const mostMs = 130;

export const median = (values: number[]) =>
  values.length ? [...values].sort((a, b) => a - b)[values.length >> 1] : undefined;

// The lateness that recurs, from how late the latest chunk of each part of a time came: what two of them reached that lie
// this many parts apart. With another between them, one stall doesn't set it, however long, as what it held arrives at
// once.
export const recurringMs = (latestMs: number[], apart = 2) => {
  let earlierMs = -Infinity,
    recursMs = -Infinity;
  for (let i = apart; i < latestMs.length; i++) {
    earlierMs = Math.max(earlierMs, latestMs[i - apart]!);
    recursMs = Math.max(recursMs, Math.min(earlierMs, latestMs[i]!));
  }
  return recursMs;
};

// Lateness recurs in a listen once it comes back after this long: a burst of stalls that's over sooner would move a
// listener only after it, for a minute and for nothing.
export const apartSeconds = 5;
// How late sound comes: what recurs, and at least what's usual.
export function lateMs(latestMs: number[], apart?: number) {
  const usualMs = median(latestMs)!;
  return Math.max(usualMs, Math.min(recurringMs(latestMs, apart), usualMs + mostMs));
}
// Every listener has this much for what comes late, on its way to Core or from there. On a cable single chunks do too:
// with less they're heard, and more saves hardly any.
export const calmMs = 7;
