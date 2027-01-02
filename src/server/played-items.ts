import { setImmediate } from "node:timers/promises";

import type { QueueEntry } from "../shared/protocol";
import { providerForUrl, providerNames } from "../shared/providers";
import { howItAnswers } from "../shared/search-words";
import type { HistoryItem } from "../shared/viewing";
import type { ViewingServices } from "./catalog-request";
import { playsSince } from "./continue";
import { playbackMediaId } from "./progress";
import { publicPage } from "./series";
import type { Store } from "./store";

const wordsOf = (item: HistoryItem | null, source: QueueEntry | null) =>
  [
    item?.title,
    source?.creator?.title,
    source?.subtitle,
    source?.collection?.title,
    source?.collection?.parent?.title,
  ].join(" ");
export const searchHistory = async (
  store: Store,
  query: string,
  limit: number,
  signal: AbortSignal
) => {
  const answers = howItAnswers(query);
  const latest = new Map<string, number>();
  for await (const plays of playsSince(store, 0)) {
    if (signal.aborted) return [];
    for (const { mediaId, lastPlayedAt } of plays)
      latest.set(mediaId, Math.max(lastPlayedAt, latest.get(mediaId) ?? 0));
  }
  const plays = [...latest].toSorted(([, a], [, b]) => b - a);
  const found: { item: HistoryItem; answer: number }[] = [];
  let sure = 0;
  for (const [index, [mediaId]] of plays.entries()) {
    // oxlint-disable-next-line no-await-in-loop -- lets Core answer others between two parts of a long history
    if (index && index % 100 === 0) await setImmediate();
    if (signal.aborted || sure === limit) break;
    const item = store.sharedProgress(mediaId),
      source = store.historySource(mediaId);
    const answer = answers(wordsOf(item, source));
    if (!item || !answer) continue;
    found.push({ item, answer });
    if (answer === 3) sure++;
  }
  return found
    .toSorted((a, b) => b.answer - a.answer)
    .slice(0, limit)
    .map(({ item }) => item);
};
export const historyView = (
  { store, session }: ViewingServices,
  item: HistoryItem
): HistoryItem => {
  const { queue, currentEntryId } = session.state;
  const queueEntry =
    queue.find(
      (entry) =>
        entry.id === currentEntryId && playbackMediaId(entry) === item.mediaId
    ) ?? queue.findLast((entry) => playbackMediaId(entry) === item.mediaId);
  const saved = store.historySource(item.mediaId);
  const source = queueEntry
    ? {
        ...queueEntry,
        ...(saved?.source === queueEntry.source
          ? {
              creator: saved.creator ?? queueEntry.creator,
              subtitle: saved.subtitle ?? queueEntry.subtitle,
              description: saved.description ?? queueEntry.description,
              thumbnail: saved.thumbnail ?? queueEntry.thumbnail,
              images: saved.images ?? queueEntry.images,
              collection:
                queueEntry.collection ??
                (saved.id === queueEntry.id ? saved.collection : undefined),
            }
          : {}),
      }
    : saved;
  const provider =
    source && providerForUrl(source.source.replace(/^web:/u, ""));
  const sourceLabel = provider ? providerNames[provider] : "Online";
  const url = source && publicPage(source);
  return {
    ...item,
    ...(url ? { url } : {}),
    ...(queueEntry ? { queueEntryId: queueEntry.id } : {}),
    ...(source
      ? {
          playable: true,
          creator: source.creator,
          thumbnail: source.thumbnail,
          images: source.images,
          subtitle: source.subtitle,
          description: source.description,
          collection: source.collection,
          sourceLabel,
        }
      : {}),
  };
};
