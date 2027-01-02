import { setImmediate } from "node:timers/promises";

import { constVoid } from "effect/Function";

import type { QueueEntry } from "../shared/protocol";
import { mediaIdentity } from "../shared/providers";
import { continueShown, type HistoryItem } from "../shared/viewing";
import { logFailure } from "./log";
import { playbackMediaId } from "./progress";
import { ProviderError } from "./providers/http";
import { publicPage, seriesOfEntry } from "./series";
import type { Store } from "./store";

const atOnce = 100;

export async function* playsSince(store: Store, time: number) {
  let after = 0;
  for (;;) {
    const plays = store.playedSince(time, after);
    if (!plays.length) return;
    yield plays;
    after = plays.at(-1)?.row ?? after;
    // oxlint-disable-next-line no-await-in-loop -- lets Core answer others between two parts of a long history
    await setImmediate();
  }
}

export function createContinue({
  store,
  nextEpisode,
  onChange = constVoid,
}: {
  store: Store;
  nextEpisode?: (finished: QueueEntry) => Promise<QueueEntry | undefined>;
  onChange?: () => void;
}) {
  const known = new Map<
    string,
    { identity?: string; series?: string; readAt: number }
  >();
  const about = (mediaId: string, playedAt: number) => {
    const kept = known.get(mediaId);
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
  const latestSince = async (time: number) => {
    const latest = new Map<string, { mediaId: string; at: number }>();
    let read = 0;
    for await (const plays of playsSince(store, time))
      for (const { mediaId, lastPlayedAt: at, isSkipped } of plays) {
        // oxlint-disable-next-line no-await-in-loop -- lets Core answer others between two parts of a long history
        if (!known.has(mediaId) && ++read % atOnce === 0) await setImmediate();
        const { identity, series } = about(mediaId, at);
        for (const key of [identity, isSkipped ? undefined : series])
          if (key && at > (latest.get(key)?.at ?? 0))
            latest.set(key, { mediaId, at });
      }
    return latest;
  };
  const withoutOld = async (held: ReturnType<Store["unfinishedHistory"]>) => {
    const oldest = held.at(-1);
    if (!oldest) return [];
    const latest = await latestSince(oldest.at);
    const shown = new Set<string>();
    return held.flatMap(({ item, at }) => {
      const { identity, series } = about(item.mediaId, item.lastPlayedAt ?? 0);
      if (
        [identity, series].some((key) => key && (latest.get(key)?.at ?? 0) > at)
      )
        return [];
      if (series && shown.has(series)) return [];
      if (series) shown.add(series);
      return [item];
    });
  };
  const follow = async (finished: QueueEntry, at: number, isLate = false) => {
    try {
      const next = await nextEpisode?.(finished);
      const mediaId = next && playbackMediaId(next);
      const wasThere =
        isLate &&
        !!mediaId &&
        store.sharedProgress(mediaId)?.lastPlayedAt === null;
      if (next && !wasThere) {
        store.waitInContinue(
          next,
          at,
          store.progressOwner(playbackMediaId(finished) ?? "")
        );
        onChange();
      }
      return true;
    } catch (error) {
      return (
        error instanceof ProviderError && [400, 404].includes(error.status)
      );
    }
  };
  const fill = async () => {
    if (!nextEpisode || store.isContinueFilled()) return;
    let read = 0;
    const waiting = new Map<string, number>();
    for (const { mediaId, continueAt } of store.waitingEpisodes()) {
      // oxlint-disable-next-line no-await-in-loop -- lets Core answer others between two parts of a long history
      if (++read % atOnce === 0) await setImmediate();
      const { series } = about(mediaId, 0);
      if (series)
        waiting.set(series, Math.max(continueAt, waiting.get(series) ?? 0));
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
      // oxlint-disable-next-line no-await-in-loop -- lets Core answer others between two parts of a long history
      if (++read % atOnce === 0) await setImmediate();
      const entry =
        store.sharedProgress(mediaId)?.watched && store.historySource(mediaId);
      if (entry) finished.push({ entry, at });
    }
    let isWhole = true;
    for (const { entry, at } of finished)
      // oxlint-disable-next-line no-await-in-loop -- asks a website for one next episode at a time
      if (!(await follow(entry, at, true))) isWhole = false;
    if (isWhole) store.saveContinueFilled();
  };
  const fillOnce = async () => {
    try {
      await fill();
    } catch (error) {
      logFailure("Continue couldn't be filled", error);
    }
  };
  let filling: Promise<void> | undefined;
  return {
    follow,
    async unfinished(limit: number): Promise<HistoryItem[]> {
      for (let count = limit; ; count *= 2) {
        const held = store.unfinishedHistory(count);
        // oxlint-disable-next-line no-await-in-loop -- reads further back only when this part shows too little
        const items = await withoutOld(held);
        if (items.length < limit && held.length === count) continue;
        filling ??= fillOnce();
        return items.slice(0, limit);
      }
    },
  };
}
