import type { QueueEntry } from "../shared/protocol";
import {
  mediaIdentity,
  providerForUrl,
  providerMediaPage,
  type ProviderId,
} from "../shared/providers";

// The sources whose lists are series. The next song of an album, or video of a playlist, isn't an episode to continue.
const seriesSources: (ProviderId | undefined)[] = [
  "streamingcommunity",
  "movies123",
  "animesaturn",
  "animeunity",
  "raiplay",
];
const pageOf = ({ source }: QueueEntry) => source.replace(/^web:/, "");
export const isEpisode = (entry: QueueEntry) =>
  seriesSources.includes(providerForUrl(pageOf(entry)));

/** Its page on a provider, which a client may see: never a radio station's, a stream's or a direct link. */
export const publicPage = (entry: QueueEntry) =>
  entry.source.startsWith("web:") && !entry.endless && entry.kind !== "radio"
    ? providerMediaPage(pageOf(entry))
    : undefined;

/** The page of a series or a programme, from its own or one of its seasons'. */
export const seriesPage = (url: string) => url.replace(/\/(?:season-\d+|ContentSet-[^/]+)$/, "");

/** What an episode is one of, the same in each of its seasons; nothing for a film, or where its source didn't say. */
export function seriesOf(entry: QueueEntry) {
  if (!isEpisode(entry)) return;
  // StreamingCommunity's address moves, and its episodes say of which title they are.
  if (providerForUrl(pageOf(entry)) === "streamingcommunity")
    return /^(streamingcommunity:\d+):\d+$/.exec(mediaIdentity(pageOf(entry)) ?? "")?.[1];
  const { collection } = entry;
  const page = collection?.parent ?? collection;
  // RaiPlay's collections hold films that have nothing to do with one another.
  return page && !page.url.includes("/collezioni/") ? seriesPage(page.url) : undefined;
}
