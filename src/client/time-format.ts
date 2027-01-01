import { Predicate } from "effect";

import type { QueueEntry } from "../shared/protocol";

export const language = "en-GB";

const clock = new Intl.DateTimeFormat(language, {
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});
export const formatClock = (at: number) => clock.format(at);

export function formatEndTime(seconds: number, now = Date.now()) {
  return formatClock(now + Math.max(0, seconds) * 1000);
}

export function formatSeen(at: number, now = Date.now()) {
  const minutes = Math.floor((now - at) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const midnight = (time: number) => new Date(time).setHours(0, 0, 0, 0);
  const days = Math.round((midnight(now) - midnight(at)) / 86_400_000);
  const hours = Math.floor(minutes / 60);
  if (days === 0 || hours < 6)
    return `${hours} ${hours === 1 ? "hour" : "hours"} ago`;
  if (days === 1) return "yesterday";
  const date = new Date(at);
  return days < 7
    ? date.toLocaleDateString(language, { weekday: "long" })
    : date.toLocaleDateString(language, {
        month: "short",
        day: "numeric",
        ...(date.getFullYear() === new Date(now).getFullYear()
          ? {}
          : { year: "numeric" }),
      });
}

export const isToday = (at: number, now = Date.now()) =>
  new Date(at).toDateString() === new Date(now).toDateString();

const dayFormat = new Intl.DateTimeFormat(language, {
  day: "numeric",
  month: "short",
  year: "numeric",
});
export const formatDay = (day: string | number) => {
  const date = new Date(typeof day === "string" ? `${day}T00:00` : day);
  return Number.isNaN(date.getTime()) ? String(day) : dayFormat.format(date);
};

export function knownLength(entry: QueueEntry): number | null {
  return entry.endless ||
    Predicate.isNullish(entry.duration) ||
    !Number.isFinite(entry.duration)
    ? null
    : Math.max(0, entry.duration);
}

export function formatRuntime(seconds: number) {
  const minutes = Math.max(0, Math.ceil(seconds / 60));
  const hours = Math.floor(minutes / 60),
    rest = minutes % 60;
  return hours ? `${hours}h${rest ? ` ${rest}m` : ""}` : `${minutes} min`;
}
