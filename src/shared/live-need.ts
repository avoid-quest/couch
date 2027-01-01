export const windowSeconds = 60;
export const steadyMs = 5;
export const followNeed = (beforeMs: number | undefined, needMs: number) =>
  beforeMs === undefined || needMs > beforeMs || needMs < beforeMs - steadyMs
    ? needMs
    : beforeMs;
export const mostMs = 130;

export const median = (values: number[]) =>
  values.length
    ? [...values].sort((a, b) => a - b)[values.length >> 1]
    : undefined;

export const recurringMs = (latestMs: number[], apart = 2) => {
  let earlierMs = -Infinity,
    recursMs = -Infinity;
  for (let i = apart; i < latestMs.length; i++) {
    earlierMs = Math.max(earlierMs, latestMs[i - apart]!);
    recursMs = Math.max(recursMs, Math.min(earlierMs, latestMs[i]!));
  }
  return recursMs;
};

export const apartSeconds = 5;
export function lateMs(latestMs: number[]) {
  const usualMs = median(latestMs)!;
  return Math.max(usualMs, Math.min(recurringMs(latestMs), usualMs + mostMs));
}
export const calmMs = 7;
