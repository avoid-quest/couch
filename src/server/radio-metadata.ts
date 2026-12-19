import { isSourceError } from "@avoid.quest/sources";
import type { Radio } from "@avoid.quest/sources/radio";
import type { Effect } from "effect";
import type { RadioProgrammeDetails, RadioScheduleEntry } from "../shared/radio";
import { radioHttpUrl } from "./radio-playlists";

/** Kit's live status for a curated station, with its programmes. */
export type RadioLiveStatus = NonNullable<Effect.Success<ReturnType<typeof Radio.getLiveStatus>>>;

const text = (value: string | undefined, limit: number) =>
  value && value.length <= limit && value.trim() ? value.trim() : undefined;

function programme(
  status: RadioLiveStatus,
  stationId: string,
  streamUrl: string,
  now: number,
): RadioProgrammeDetails | null {
  const title = text(status.title, 500);
  if (
    !status.isLive ||
    !title ||
    (status.channelUrl !== undefined && radioHttpUrl(status.channelUrl) !== streamUrl) ||
    !Number.isFinite(status.sampledAt) ||
    status.sampledAt > now + 60_000 ||
    !Number.isFinite(status.expiresAt) ||
    status.expiresAt <= now ||
    status.expiresAt <= status.sampledAt ||
    status.expiresAt > now + 24 * 60 * 60_000
  )
    return null;
  const artworkUrl = radioHttpUrl(status.images?.[0]?.url);
  const programmeUrl = radioHttpUrl(status.itemUrl);
  const description = text(status.description, 10_000);
  const details = Object.fromEntries(
    (["genre", "artist", "album"] as const).flatMap((key) => {
      const value = text(status[key], 500);
      return value ? [[key, value]] : [];
    }),
  );
  const bitrate =
    status.bitrate !== undefined &&
    Number.isFinite(status.bitrate) &&
    status.bitrate > 0 &&
    status.bitrate <= 10_000
      ? status.bitrate
      : undefined;
  return {
    ...details,
    ...(bitrate ? { bitrate } : {}),
    stationId,
    provider: "radio",
    title,
    sampledAt: status.sampledAt,
    expiresAt: status.expiresAt,
    ...(artworkUrl ? { artworkUrl } : {}),
    ...(programmeUrl ? { programmeUrl } : {}),
    ...(description ? { description } : {}),
  };
}

// The next day of a station's schedule, at most 48 shows.
function schedule(status: RadioLiveStatus, now: number): RadioScheduleEntry[] {
  const rows: RadioScheduleEntry[] = [];
  for (const row of status.programmes ?? []) {
    const title = text(row.title, 500);
    if (
      !title ||
      row.start === undefined ||
      row.end === undefined ||
      row.end <= now ||
      row.start > now + 24 * 60 * 60_000
    )
      continue;
    const artworkUrl = radioHttpUrl(row.images?.[0]?.url);
    const description = text(row.description, 10_000);
    rows.push({
      id: `${row.start}-${row.end}`,
      title,
      start: row.start,
      end: row.end,
      ...(description ? { description } : {}),
      ...(artworkUrl ? { artworkUrl } : {}),
      ...(row.categories?.length ? { categories: [...row.categories] } : {}),
    });
    if (rows.length >= 48) break;
  }
  return rows;
}

type Result = {
  programme: RadioProgrammeDetails | null;
  programmes: RadioScheduleEntry[];
  retryAt: number;
};

// Kit reads each station's own service. This hub shares its validated answer
// between discovery and active playback.
export function createRadioMetadata({
  read,
  now = Date.now,
  signal,
}: {
  read: (stationId: string, signal: AbortSignal) => Promise<RadioLiveStatus | null>;
  now?: () => number;
  signal?: AbortSignal;
}) {
  const cache = new Map<string, Result>();
  const pending = new Map<string, Promise<Result>>();
  const empty = (): Result => ({ programme: null, programmes: [], retryAt: now() });

  async function wait(work: Promise<Result>, callerSignal?: AbortSignal): Promise<Result> {
    if (!callerSignal) return work;
    const canceled = Promise.withResolvers<Result>();
    const cancel = () => canceled.resolve(empty());
    callerSignal.addEventListener("abort", cancel, { once: true });
    if (callerSignal.aborted) cancel();
    try {
      return await Promise.race([work, canceled.promise]);
    } finally {
      callerSignal.removeEventListener("abort", cancel);
    }
  }

  return {
    /** Reads again on the next request (one may have failed while the network was down), keeping what loaded. */
    expire() {
      for (const [key, result] of cache) cache.set(key, { ...result, retryAt: 0 });
    },
    async get(stationId: string, streamUrl: string, callerSignal?: AbortSignal): Promise<Result> {
      if (signal?.aborted || callerSignal?.aborted) return empty();
      const key = `${stationId}\0${streamUrl}`;
      const cached = cache.get(key);
      if (cached && cached.retryAt > now()) return cached;
      const existing = pending.get(key);
      if (existing) return wait(existing, callerSignal);
      const work = (async () => {
        // A failed read keeps the shows that haven't ended yet.
        let result: Result = {
          programme:
            cached?.programme && cached.programme.expiresAt > now() ? cached.programme : null,
          programmes: cached?.programmes.filter((row) => row.end > now()) ?? [],
          retryAt: now() + 60_000,
        };
        try {
          const deadline = AbortSignal.any(
            [signal, AbortSignal.timeout(10_000)].filter((value): value is AbortSignal => !!value),
          );
          const status = await read(stationId, deadline);
          if (status) {
            const current = programme(status, stationId, streamUrl, now());
            const programmes = schedule(status, now());
            const fresh = Math.min(status.expiresAt, now() + 15 * 60_000);
            result = {
              programme: current,
              programmes,
              retryAt: current?.expiresAt ?? (fresh > now() ? fresh : result.retryAt),
            };
          }
        } catch (error) {
          /* Programme metadata never prevents browsing or audio playback. */
          if (isSourceError(error) && error._tag === "RateLimited" && error.retryAfterMs)
            result.retryAt = now() + Math.min(Math.max(error.retryAfterMs, 60_000), 15 * 60_000);
        }
        if (!signal?.aborted) {
          if (cache.size >= 100) cache.delete(cache.keys().next().value!);
          cache.set(key, result);
        }
        return result;
      })().finally(() => {
        pending.delete(key);
      });
      pending.set(key, work);
      // A caller can leave without canceling another listener's shared fetch.
      return wait(work, callerSignal);
    },
  };
}
