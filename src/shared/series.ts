import type { MediaCollection } from "./media";
import { mediaIdentity, providerForUrl, type ProviderId } from "./providers";

const seriesSources: (ProviderId | undefined)[] = [
  "streamingcommunity",
  "movies123",
  "animesaturn",
  "animeunity",
  "raiplay",
];
export const isEpisodePage = (url: string) =>
  seriesSources.includes(providerForUrl(url));

export const seriesPage = (url: string) =>
  url.replace(/\/(?:season-\d+|ContentSet-[^/]+)$/u, "");

export function seriesOf(url: string, collection?: MediaCollection | null) {
  if (!isEpisodePage(url)) return;
  if (providerForUrl(url) === "streamingcommunity")
    return /^(?<series>streamingcommunity:\d+):\d+$/u.exec(
      mediaIdentity(url) ?? ""
    )?.groups?.series;
  const page = collection?.parent ?? collection;
  return page && !page.url.includes("/collezioni/")
    ? seriesPage(page.url)
    : undefined;
}
