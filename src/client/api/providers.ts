import { errorText } from "../error-text";
import { infiniteQueryOptions, queryOptions } from "@tanstack/react-query";
import type { BrowseRequest, ProviderId, ProviderItem, ProviderPage } from "../../shared/providers";
import { apiFetch, apiJson, type ApiCredentials } from "./client";

export type ProviderSearchPage = ProviderPage & { warning?: string };

export const providerPageQuery = (
  credentials: ApiCredentials,
  provider: ProviderId,
  request: BrowseRequest,
) =>
  queryOptions({
    queryKey: ["search", "provider-page", provider, request] as const,
    queryFn: async ({ signal }) => {
      const page = await browse(credentials, provider, request, signal);
      const season = page.items[0];
      // Only an opened, complete one-season series skips the season chooser.
      if (
        provider !== "streamingcommunity" ||
        !request.url ||
        request.cursor ||
        page.nextCursor ||
        page.item?.kind !== "collection" ||
        !/\/titles\/\d+(?:-[\w-]+)?$/.test(new URL(request.url).pathname) ||
        page.items.length !== 1 ||
        season?.kind !== "collection" ||
        !season.url.startsWith(`${page.item.url}/season-`)
      )
        return page;
      try {
        const episodes = await browse(credentials, provider, { url: season.url }, signal);
        return episodes.items.length &&
          episodes.items.every((item) => item.kind === "media") &&
          !episodes.nextCursor
          ? { ...page, items: episodes.items }
          : page;
      } catch (error) {
        signal.throwIfAborted();
        return {
          ...page,
          warning: errorText(error),
        };
      }
    },
    staleTime: provider === "twitch" ? 20_000 : 60_000,
    retry: false,
  });

async function browse(
  credentials: ApiCredentials,
  provider: ProviderId,
  target: BrowseRequest,
  signal: AbortSignal,
): Promise<ProviderSearchPage> {
  // These sites, and RaiPlay's catalogue below, refuse a search of one letter.
  const oneLetter = !target.url && !!target.query && target.query.trim().length < 2;
  if (oneLetter && ["movies123", "animesaturn", "animeunity"].includes(provider))
    return { items: [] };
  const read = (request: BrowseRequest) =>
    apiFetch(
      credentials,
      `/api/providers/${provider}/items?${new URLSearchParams(Object.entries({ q: request.query, url: request.url, cursor: request.cursor }).filter((entry): entry is [string, string] => !!entry[1]))}`,
      { signal },
      30_000,
    ).then((response) => response.json() as Promise<ProviderPage>);
  if (provider !== "raiplay" || !target.query || target.cursor) return read(target);
  // A channel's name can still hold the letter ("4" finds Rai 4).
  const [catalogue, live] = await Promise.allSettled([
    oneLetter ? { items: [] } : read(target),
    read({ url: "https://www.raiplay.it/dirette" }),
  ]);
  signal.throwIfAborted();
  const normalize = (value: string) => value.toLocaleLowerCase().replace(/\s/g, "");
  const channels =
    live.status === "fulfilled"
      ? live.value.items.filter((item) => normalize(item.title).includes(normalize(target.query!)))
      : [];
  if (catalogue.status === "rejected" && !channels.length) throw catalogue.reason;
  const result: ProviderPage = catalogue.status === "fulfilled" ? catalogue.value : { items: [] };
  return {
    ...result,
    items: [
      ...channels,
      ...result.items.filter((item) => !channels.some((channel) => channel.id === item.id)),
    ],
    ...(catalogue.status === "rejected" || live.status === "rejected"
      ? {
          warning: "Some of RaiPlay didn't load. Search again to see it.",
        }
      : {}),
  };
}

// External catalogs are not Couch state: keep them outside pushed domains so a
// kept item does not re-run every open provider search.
export const providerBrowseQuery = (
  credentials: ApiCredentials,
  provider: ProviderId,
  request: BrowseRequest,
) =>
  infiniteQueryOptions({
    queryKey: ["search", "providers", provider, request] as const,
    initialPageParam: request.cursor as string | undefined,
    queryFn: ({ pageParam, signal }) =>
      browse(credentials, provider, { ...request, cursor: pageParam }, signal),
    getNextPageParam: (page: ProviderSearchPage) => page.nextCursor || undefined,
    staleTime: provider === "twitch" ? 20_000 : 60_000,
    retry: false,
  });

export const providerFavoritesQuery = (credentials: ApiCredentials) =>
  queryOptions({
    queryKey: ["providers", "favorites"],
    staleTime: 30_000,
    queryFn: ({ signal }) =>
      apiJson<{ favorites: ProviderItem[]; savedAt?: Record<string, number> }>(
        credentials,
        "/api/providers/favorites",
        { signal },
      ),
  });

/** The newest of what people saved, rooted in the domain its saved pages are in. A Home that stays open asks again, so Core looks again. */
export const newestQuery = (credentials: ApiCredentials) =>
  queryOptions({
    queryKey: ["providers", "newest"],
    staleTime: 30_000,
    refetchInterval: 15 * 60_000,
    queryFn: ({ signal }) =>
      apiJson<{ items: ProviderItem[]; isReading: boolean }>(credentials, "/api/new", { signal }),
  });
