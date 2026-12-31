export function formatDuration(seconds: number) {
  const value = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(value / 3600);
  const minutes = Math.floor((value % 3600) / 60);
  return `${hours ? `${hours}:${String(minutes).padStart(2, "0")}` : minutes}:${String(value % 60).padStart(2, "0")}`;
}

/** Couch speaks English whatever the browser does, so its dates and numbers do too: day first, 24 hours. */
export const language = "en-GB";

// One for all: Up next says up to 500 times each second, and making a formatter is what costs.
const clock = new Intl.DateTimeFormat(language, {
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});
/** A clock time as Couch says it everywhere, 24-hour ("18:05"). */
export const formatClock = (at: number) => clock.format(at);

export function formatEndTime(seconds: number, now = Date.now()) {
  return formatClock(now + Math.max(0, seconds) * 1000);
}

/** When a device was last seen, as people say it: just now, 10 min ago, 3 hours ago, yesterday, Tuesday, 3 Oct. */
export function formatSeen(at: number, now = Date.now()) {
  const minutes = Math.floor((now - at) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const midnight = (time: number) => new Date(time).setHours(0, 0, 0, 0);
  const days = Math.round((midnight(now) - midnight(at)) / 86_400_000);
  const hours = Math.floor(minutes / 60);
  if (days === 0 || hours < 6) return `${hours} ${hours === 1 ? "hour" : "hours"} ago`;
  if (days === 1) return "yesterday";
  const date = new Date(at);
  return days < 7
    ? date.toLocaleDateString(language, { weekday: "long" })
    : date.toLocaleDateString(language, {
        month: "short",
        day: "numeric",
        ...(date.getFullYear() === new Date(now).getFullYear() ? {} : { year: "numeric" }),
      });
}

export const isToday = (at: number, now = Date.now()) =>
  new Date(at).toDateString() === new Date(now).toDateString();

// One for all: search results format every dated hit on each render, and constructing a formatter is what costs.
const dayFormat = new Intl.DateTimeFormat(language, {
  day: "numeric",
  month: "short",
  year: "numeric",
});
/** A day ("2026-10-22", or a time in it) as a meta line says it, "22 Oct 2026": day first, so it holds no comma of its own. */
export const formatDay = (day: string | number) => {
  const date = new Date(typeof day === "string" ? `${day}T00:00` : day);
  // A source may send a day that doesn't exist, which a formatter throws at.
  return Number.isNaN(date.getTime()) ? String(day) : dayFormat.format(date);
};

/** Browsing reads runtime in minutes; the playback timeline keeps exact seconds. */
export function formatRuntime(seconds: number) {
  const minutes = Math.max(0, Math.ceil(seconds / 60));
  const hours = Math.floor(minutes / 60),
    rest = minutes % 60;
  return hours ? `${hours}h${rest ? ` ${rest}m` : ""}` : `${minutes} min`;
}
