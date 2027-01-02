import { present } from "./present";

export const windowSeconds = 60;
export const steadyMs = 5;
export const followNeed = (beforeMs: number | undefined, needMs: number) =>
  beforeMs === undefined || needMs > beforeMs || needMs < beforeMs - steadyMs
    ? needMs
    : beforeMs;
export const mostMs = 130;

export const median = (values: number[]) =>
  values.length
    ? values.toSorted((a, b) => a - b)[values.length >> 1]
    : undefined;

export const recurringMs = (latestMs: number[], apart = 2) => {
  let earlierMs = -Infinity,
    recursMs = -Infinity;
  for (let i = apart; i < latestMs.length; i++) {
    // oxlint-disable-next-line typescript/no-non-null-assertion -- it lies within the list, and a check would run for every pair
    earlierMs = Math.max(earlierMs, latestMs[i - apart]!);
    // oxlint-disable-next-line typescript/no-non-null-assertion -- it lies within the list, and a check would run for every pair
    recursMs = Math.max(recursMs, Math.min(earlierMs, latestMs[i]!));
  }
  return recursMs;
};

export const apartSeconds = 5;
export function lateMs(latestMs: number[]) {
  const usualMs = present(median(latestMs), "The usual delay");
  return Math.max(usualMs, Math.min(recurringMs(latestMs), usualMs + mostMs));
}
export const calmMs = 7;
