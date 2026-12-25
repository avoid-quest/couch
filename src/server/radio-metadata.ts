import { isSourceError, type LiveStatus } from "@avoid.quest/sources";
import type { RadioProgrammeDetails, RadioScheduleEntry } from "../shared/radio";
import { radioHttpUrl } from "./radio-playlists";

const DAY = 24 * 60 * 60_000;
const RETRY = 60_000;
const MAX_RETRY = 15 * RETRY;

const text = (value: string | undefined, limit: number) =>
  value && value.length <= limit && value.trim() ? value.trim() : undefined;

function programme(
  status: LiveStatus,
  stationId: string,
  now: number,
): RadioProgrammeDetails | null {
  const title = text(status.title, 500);
  if (!status.isLive || !title || status.expiresAt <= now) return null;
  const artworkUrl = radioHttpUrl(status.images?.[0]?.url);
  const programmeUrl = radioHttpUrl(status.itemUrl);
  const description = text(status.description, 10_000);
  const details = Object.fromEntries(
    (["genre", "artist", "album"] as const).flatMap((key) => {
      const value = text(status[key], 500);
      return value ? [[key, value]] : [];
    }),
  );
  return {
    ...details,
    ...(status.bitrate ? { bitrate: status.bitrate } : {}),
    stationId,
    provider: "radio",
    title,
    sampledAt: status.sampledAt,
    expiresAt: status.expiresAt,
    ...(artworkUrl ? { artworkUrl } : {}),
    ...(status.images && status.images.length > 1 ? { images: status.images } : {}),
    ...(programmeUrl ? { programmeUrl } : {}),
    ...(description ? { description } : {}),
  };
}

// The next day of a station's schedule, at most 48 shows. Kit has cleaned and sorted it.
const schedule = (status: LiveStatus, now: number): RadioScheduleEntry[] =>
  (status.programmes ?? [])
    .flatMap(({ title, start, end, images, description, categories }) => {
      if (start === undefined || end === undefined || end <= now || start > now + DAY) return [];
      const artworkUrl = radioHttpUrl(images?.[0]?.url);
      return [
        {
          id: `${start}-${end}`,
          title,
          start,
          end,
          ...(description ? { description } : {}),
          ...(artworkUrl ? { artworkUrl } : {}),
          ...(images && images.length > 1 ? { images } : {}),
          ...(categories?.length ? { categories: [...categories] } : {}),
        },
      ];
    })
    .slice(0, 48);

export type RadioShows = {
  programme: RadioProgrammeDetails | null;
  programmes: RadioScheduleEntry[];
};
type Result = RadioShows & { retryAt: number };

const shaped = (status: LiveStatus, stationId: string, now: number): RadioShows => ({
  programme: programme(status, stationId, now),
  programmes: schedule(status, now),
});

const retryAfter = (error: unknown) =>
  isSourceError(error) && error._tag === "RateLimited" && error.retryAfterMs
    ? Math.min(Math.max(error.retryAfterMs, RETRY), MAX_RETRY)
    : RETRY;

/**
 * What kit's stations play, in Couch's shape. `read` is kit's own, which keeps each answer until its show can change.
 * Everybody who asks while a read is on its way waits for that one, and nobody who leaves ends it for the others.
 */
export function createRadioMetadata(read: (stationId: string) => Promise<LiveStatus | null>) {
  const last = new Map<string, LiveStatus>();
  // Kit doesn't keep a failure. Without these, every look at a list would ask a broken station again.
  const failedUntil = new Map<string, number>();
  const pending = new Map<string, Promise<Result>>();

  /** What is known without asking: a show that is still on stays, and so do the coming ones. */
  function known(stationId: string): RadioShows {
    const status = last.get(stationId);
    if (!status) return { programme: null, programmes: [] };
    return shaped(
      { ...status, expiresAt: status.endsAt ?? status.expiresAt },
      stationId,
      Date.now(),
    );
  }

  function whileFailing(stationId: string, until: number): Result {
    const now = known(stationId);
    return { ...now, retryAt: Math.min(until, now.programme?.expiresAt ?? until) };
  }

  async function load(stationId: string): Promise<Result> {
    try {
      const status = await read(stationId);
      if (status) last.set(stationId, status);
      else last.delete(stationId);
      const now = Date.now();
      return {
        ...(status ? shaped(status, stationId, now) : { programme: null, programmes: [] }),
        retryAt: status && status.expiresAt > now ? status.expiresAt : now + RETRY,
      };
    } catch (error) {
      // Programme metadata never prevents browsing or playback.
      const until = Date.now() + retryAfter(error);
      failedUntil.set(stationId, until);
      return whileFailing(stationId, until);
    }
  }

  return {
    known,
    /** Reads that failed run again on the next request. */
    expire: () => failedUntil.clear(),
    get(stationId: string): Promise<Result> {
      const until = failedUntil.get(stationId) ?? 0;
      if (until > Date.now()) return Promise.resolve(whileFailing(stationId, until));
      const work =
        pending.get(stationId) ?? load(stationId).finally(() => pending.delete(stationId));
      pending.set(stationId, work);
      return work;
    },
  };
}
