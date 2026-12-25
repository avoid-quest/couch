import type { ProviderId, ProviderPage } from "../../../shared/providers";

const season = /\b(?:season|stagione)[\s-]+(\d+)/i;
const seasonOf = (item: { title: string; url: string }) =>
  Number(season.exec(`${item.title} ${item.url}`)?.[1] ?? 0);

/** Whether an address is a part of a page, by lying under the page's own: a season, a programme's set, a channel's tab. */
export const isPartOf = (url: string, page?: { url: string }) =>
  !!page && url.startsWith(`${page.url}/`);

/**
 * The part of a page that lists what's new, where the page itself lists its parts: a series' or a programme's latest
 * season, else a channel's Videos or a programme's first set, its episodes. Any other page is that list itself.
 */
export function newestPart(page: Pick<ProviderPage, "item" | "items">) {
  const parts = page.items.filter(
    (item) =>
      item.kind === "collection" &&
      // A Bandcamp fan's album can be called "Season 2" too.
      isPartOf(item.url, page.item) &&
      (seasonOf(item) || /\/videos$|\/ContentSet-/.test(item.url)),
  );
  const latest = Math.max(0, ...parts.map(seasonOf));
  return parts.find((item) => seasonOf(item) === latest);
}

const catalogues: ProviderId[] = ["streamingcommunity", "movies123", "animesaturn", "animeunity"];

/**
 * Whether a list's newest are at its end: the catalogues list a series' episodes from the first, a long anime's in
 * pages (`lastCursor`).
 */
export const newestLast = (
  provider: ProviderId,
  page: Pick<ProviderPage, "items" | "nextCursor">,
) =>
  catalogues.includes(provider) &&
  !page.nextCursor &&
  page.items.every((item) => item.kind === "media");
