import type { ProviderSearchPage } from "@/api/providers";

import { movies123Origin } from "../../../shared/movies123";
import type { ProviderId } from "../../../shared/providers";
import type { SearchHit } from "./SearchOnlineResults";

export type Catalogue = {
  provider: ProviderId;
  url: string;
  page?: ProviderSearchPage;
};

const pathOf = ({ url, page }: Catalogue) =>
  url ? new URL(page?.item?.url ?? url).pathname : "";

const postersAt: Partial<Record<ProviderId, RegExp>> = {
  streamingcommunity: /^\/(?:[a-z]{2}\/)?(?:archive|browse\/genre)\/?$/u,
  movies123:
    /^\/(?:(?:(?:movies|tv-series)(?:\/{1,2}[1-9]\d{0,3})?|home)\/?)?$/u,
  animesaturn: /^\/(?:anime(?:\/page\/[1-9]\d*)?\/?)?$/u,
  animeunity: /^\/(?:archivio\/?)?$/u,
};
export function hasPosters(catalogue: Catalogue) {
  const posters = postersAt[catalogue.provider];
  return !!posters && (!catalogue.url || posters.test(pathOf(catalogue)));
}

const holdsOnly = (
  page: ProviderSearchPage | undefined,
  kind: "collection" | "media"
) => !!page?.items.length && page.items.every((item) => item.kind === kind);

export function partsIn({ provider, url, page }: Catalogue) {
  if (!page || !holdsOnly(page, "collection")) return undefined;
  const { items } = page;
  if (provider === "streamingcommunity" && /\/titles\/\d+/u.test(url))
    return { label: "Seasons", items };
  return provider === "youtube" &&
    items.some((item) => /\/videos\/?$/u.test(item.url))
    ? { label: "What the channel has", items }
    : undefined;
}

function listsEpisodes(catalogue: Catalogue) {
  const { provider, url, page } = catalogue;
  if (/\/season-\d+|\/ContentSet-/u.test(url)) return true;
  if (provider === "movies123")
    return /^\/season\/[\w-]+-\d+\/?$/u.test(pathOf(catalogue));
  return (
    ["streamingcommunity", "animesaturn", "animeunity"].includes(provider) &&
    page?.item?.kind === "collection" &&
    holdsOnly(page, "media")
  );
}

export function nounFor(catalogue: Catalogue, hits: SearchHit[]) {
  if (catalogue.provider !== "bandcamp")
    return listsEpisodes(catalogue) ? "episodes" : "items";
  if (!catalogue.url) return "albums";
  return hits.some((hit) => hit.collection) ? "releases" : "tracks";
}

export const countOf = (count: number, noun: string, isOnePage: boolean) =>
  `${count} ${count === 1 ? noun.slice(0, -1) : noun}${isOnePage ? " on this page" : ""}`;

export const isTrackList = ({ provider, url }: Catalogue, hits: SearchHit[]) =>
  (provider === "bandcamp" || provider === "soundcloud") &&
  !!url &&
  !!hits.length &&
  hits.every((hit) => !hit.collection);

export const isTwitchChannel = ({ provider, url }: Catalogue) =>
  provider === "twitch" &&
  !!url &&
  !new URL(url).pathname.startsWith("/directory");

export function catalogueLinks(catalogue: Catalogue) {
  const { provider, url } = catalogue;
  if (provider === "twitch" && !url)
    return [{ label: "Categories", url: "https://www.twitch.tv/directory" }];
  if (provider !== "movies123" || !hasPosters(catalogue)) return [];
  const origin = url ? new URL(url).origin : movies123Origin;
  return [
    { label: "Movies", url: `${origin}/movies/` },
    { label: "TV series", url: `${origin}/tv-series/` },
  ];
}

export function filtered(hits: SearchHit[], filter: string) {
  const wanted = filter.trim().toLocaleLowerCase();
  return hits.filter((hit) =>
    `${hit.title} ${hit.meta}`.toLocaleLowerCase().includes(wanted)
  );
}
