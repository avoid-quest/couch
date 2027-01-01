import { setImmediate } from "node:timers/promises";
import type { QueueEntry } from "../shared/protocol";
import { mediaIdentity } from "../shared/providers";
import { continueShown, type HistoryItem } from "../shared/viewing";
import { playbackMediaId } from "./progress";
import { ProviderError } from "./providers/http";
import { publicPage, seriesOfEntry } from "./series";
import type { Store } from "./store";

// About a millisecond's worth of what has to be read from the store one by one, before Live's sound may pass.
const atOnce = 100;

/** Every play since `time`, a few hundred at a time with a breath between, so Live's sound passes. */
export async function* playsSince(store: Store, time: number) {
  let after = 0;
  for (;;) {
    const plays = store.playedSince(time, after);
    if (!plays.length) return;
    yield plays;
    after = plays.at(-1)?.row ?? after;
    await setImmediate();
  }
}

/** What Continue holds: what somebody left halfway and the episodes whose turn it is, one for each series. */
export function createContinue({
  store,
  nextEpisode,
  onChange = () => {},
}: {
  store: Store;
  /** The episode after one, as its site lists them. */
  nextEpisode?: (finished: QueueEntry) => Promise<QueueEntry | undefined>;
  onChange?: () => void;
}) {
  // A media ID is its source's hash, so its identity never changes. Kept, as Continue compares every play since its
  // oldest item on the thread that also sends Live's sound.
  const known = new Map<string, { identity?: string; series?: string; readAt: number }>();
  const about = (mediaId: string, playedAt: number) => {
    const kept = known.get(mediaId);
    // A pasted episode's series comes as it plays, with its page; a film stays without.
    if (kept && (kept.series || kept.readAt >= playedAt)) return kept;
    const source = store.historySource(mediaId);
    const page = source && publicPage(source);
    const found = {
      identity: page ? mediaIdentity(page) : undefined,
      series: source ? seriesOfEntry(source) : undefined,
      readAt: playedAt,
    };
    if (source) known.set(mediaId, found);
    return found;
  };
  /**
   * The latest play since `time` of each programme and of each series. One programme can be in history twice, under each
   * form of link it played from (a share's ?si=, a moved catalogue).
   */
  const latestSince = async (time: number) => {
    const latest = new Map<string, { mediaId: string; at: number }>();
    let read = 0;
    for await (const plays of playsSince(store, time))
      for (const { mediaId, lastPlayedAt: at, isSkipped } of plays) {
        // Core's first call works out every identity: about a millisecond's worth at a time, so Live's sound passes.
        if (!known.has(mediaId) && ++read % atOnce === 0) await setImmediate();
        const { identity, series } = about(mediaId, at);
        // Who only looked into another episode is still where they were.
        for (const key of [identity, isSkipped ? undefined : series])
          if (key && at > (latest.get(key)?.at ?? 0)) latest.set(key, { mediaId, at });
      }
    return latest;
  };
  /** Only its latest play says whether something is unfinished, and where a series was left. */
  const withoutOld = async (held: ReturnType<Store["unfinishedHistory"]>) => {
    const oldest = held.at(-1);
    if (!oldest) return [];
    const latest = await latestSince(oldest.at);
    const shown = new Set<string>();
    return held.flatMap(({ item, at }) => {
      const { identity, series } = about(item.mediaId, item.lastPlayedAt ?? 0);
      if ([identity, series].some((key) => key && (latest.get(key)?.at ?? 0) > at)) return [];
      if (series && shown.has(series)) return [];
      if (series) shown.add(series);
      return [item];
    });
  };
  /**
   * Has the episode after a finished one wait in Continue; `isLate` for one finished long ago. Whether its site could say
   * which that is.
   */
  const follow = async (finished: QueueEntry, at: number, isLate = false) => {
    try {
      const next = await nextEpisode?.(finished);
      const mediaId = next && playbackMediaId(next);
      // One that is known though nobody played it was there since, and somebody took it out.
      const wasThere = isLate && !!mediaId && store.sharedProgress(mediaId)?.lastPlayedAt === null;
      if (next && !wasThere) {
        store.waitInContinue(next, at, store.progressOwner(playbackMediaId(finished) ?? ""));
        onChange();
      }
      return true;
    } catch (error) {
      // A series that is gone, or that Couch can't list, stays so.
      return error instanceof ProviderError && [400, 404].includes(error.status);
    }
  };
  /**
   * What was finished before Couch kept the next episode gets it once: as many series as Continue shows, one after the
   * other. If a site doesn't answer, Core tries again after its next start.
   */
  const fill = async () => {
    if (!nextEpisode || store.isContinueFilled()) return;
    let read = 0;
    const waiting = new Map<string, number>();
    for (const { mediaId, continueAt } of store.waitingEpisodes()) {
      if (++read % atOnce === 0) await setImmediate();
      const { series } = about(mediaId, 0);
      if (series) waiting.set(series, Math.max(continueAt, waiting.get(series) ?? 0));
    }
    const last = [...(await latestSince(0))]
      .filter(([key, { mediaId, at }]) => {
        const { series } = about(mediaId, at);
        return series === key && (waiting.get(series) ?? 0) < at;
      })
      .toSorted(([, a], [, b]) => b.at - a.at);
    const finished: { entry: QueueEntry; at: number }[] = [];
    for (const [, { mediaId, at }] of last) {
      if (finished.length === continueShown) break;
      if (++read % atOnce === 0) await setImmediate();
      const entry = store.sharedProgress(mediaId)?.watched && store.historySource(mediaId);
      if (entry) finished.push({ entry, at });
    }
    let isWhole = true;
    for (const { entry, at } of finished) if (!(await follow(entry, at, true))) isWhole = false;
    if (isWhole) store.saveContinueFilled();
  };
  let filling: Promise<void> | undefined;
  return {
    follow,
    async unfinished(limit: number): Promise<HistoryItem[]> {
      // What a series left behind takes places, so more are read until there are enough.
      for (let count = limit; ; count *= 2) {
        const held = store.unfinishedHistory(count);
        const items = await withoutOld(held);
        if (items.length < limit && held.length === count) continue;
        // Behind the answer, so that the two never hold Core up together.
        filling ??= fill().catch((error) => console.error("Continue couldn't be filled", error));
        return items.slice(0, limit);
      }
    },
  };
}
