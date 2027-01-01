import type { MediaCollection } from "./media";
import { mediaIdentity, providerForUrl, type ProviderId } from "./providers";

// The sources whose lists are series. The next song of an album, or video of a playlist, isn't an episode to continue.
const seriesSources: (ProviderId | undefined)[] = [
  "streamingcommunity",
  "movies123",
  "animesaturn",
  "animeunity",
  "raiplay",
];
export const isEpisodePage = (url: string) => seriesSources.includes(providerForUrl(url));

/** The page of a series or a programme, from its own or one of its seasons'. */
export const seriesPage = (url: string) => url.replace(/\/(?:season-\d+|ContentSet-[^/]+)$/, "");

/** What an episode is one of, the same in each of its seasons; nothing for a film, or where its source didn't say. */
export function seriesOf(url: string, collection?: MediaCollection | null) {
  if (!isEpisodePage(url)) return;
  // StreamingCommunity's address moves, and its episodes say of which title they are.
  if (providerForUrl(url) === "streamingcommunity")
    return /^(streamingcommunity:\d+):\d+$/.exec(mediaIdentity(url) ?? "")?.[1];
  const page = collection?.parent ?? collection;
  // RaiPlay's collections hold films that have nothing to do with one another.
  return page && !page.url.includes("/collezioni/") ? seriesPage(page.url) : undefined;
}
