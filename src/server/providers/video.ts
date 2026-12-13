import { AnimeSaturn } from "@avoid.quest/sources/animesaturn";
import { AnimeUnity } from "@avoid.quest/sources/animeunity";
import { Movies123 } from "@avoid.quest/sources/movies123";
import type { BrowseRequest, ProviderPage } from "../../shared/providers";
import { animeSaturnPageUrl } from "../../shared/animesaturn";
import { animeUnitySiteOrigin, animeUnityPageUrl } from "../../shared/animeunity";
import { movies123PageUrl, movies123SiteOrigin } from "../../shared/movies123";
import { ProviderError, catalogueTransport } from "./http";
import { animeTracker, runSource, sourceItem, sourcePage } from "./source";

const videoSites = {
  animeunity: {
    source: AnimeUnity,
    page: animeUnityPageUrl,
    chunk: 120,
    options: { servers: [animeUnitySiteOrigin], trackers: [animeTracker] },
  },
  animesaturn: { source: AnimeSaturn, page: animeSaturnPageUrl, chunk: 50, options: {} },
  movies123: {
    source: Movies123,
    page: movies123PageUrl,
    chunk: 0,
    options: { servers: [movies123SiteOrigin] },
  },
};
export type VideoSite = keyof typeof videoSites;

function videoCatalogue(provider: VideoSite) {
  const { source, page, chunk, options } = videoSites[provider];
  const title = async (url: string, signal?: AbortSignal, request = catalogueTransport.fetch) => {
    const target = page(url);
    if (!target) throw new ProviderError(`Choose a ${source.name} title.`, 400);
    const value = await runSource(source.get(target.href, options), signal, request);
    return { item: sourceItem(provider, value) };
  };

  async function browse(
    input: BrowseRequest,
    signal?: AbortSignal,
    request = catalogueTransport.fetch,
  ): Promise<ProviderPage> {
    const query = input.query?.trim();
    const cursor = input.cursor;
    const url = input.url && page(input.url);
    if (query && (query.length < 2 || query.length > 200 || /[\u0000-\u001f\u007f]/.test(query)))
      throw new ProviderError(`Search ${source.name} with 2 to 200 characters.`, 400);
    if (cursor !== undefined && !/^(?:0|[1-9]\d{0,5})$/.test(cursor))
      throw new ProviderError("Invalid catalogue cursor.", 400);
    if (!url || query) {
      const params = { ...options, cursor };
      const result = await runSource(
        query ? source.search(query, params) : source.list(input.url || undefined, params),
        signal,
        request,
      );
      const section =
        provider === "movies123"
          ? input.url?.includes("/tv-series")
            ? " · TV Series"
            : " · Movies"
          : "";
      return {
        title: query ? `${source.name}: ${query}` : `${source.name}${section}`,
        items: result.items.map((row) => sourceItem(provider, row)),
        nextCursor: result.nextCursor,
      };
    }
    const start = provider === "animeunity" ? 1 : 0;
    if (
      cursor !== undefined &&
      (!chunk ||
        source.parseUrl(url.href)?.shape !== "collection" ||
        (provider === "animeunity" && (Number(cursor) - 1) % chunk !== 0))
    )
      throw new ProviderError("Invalid episode page.", 400);
    if (cursor && Number(cursor) > start) {
      const result = await runSource(
        source.list(url.href, { ...options, cursor }),
        signal,
        request,
      );
      const items = result.items.map((row) => sourceItem(provider, row));
      const parent = items[0]?.collection;
      return { title: parent?.title, items, nextCursor: result.nextCursor };
    }
    const value = await runSource(source.get(url.href, options), signal, request);
    const result = sourcePage(provider, value);
    if (chunk && (result.count ?? 0) > chunk)
      result.nextCursor = String(provider === "animeunity" ? chunk + 1 : 1);
    return result;
  }

  async function load(
    url: string,
    signal?: AbortSignal,
    request = catalogueTransport.fetch,
  ): Promise<ProviderPage> {
    if (!page(url)) throw new ProviderError(`Choose a ${source.name} title to queue.`, 400);
    const cancellation = AbortSignal.any([
      ...(signal ? [signal] : []),
      AbortSignal.timeout(30_000),
    ]);
    const result = await browse({ url }, cancellation, request);
    if ((result.count ?? 0) > 500)
      throw new ProviderError(
        `This ${source.name} title has more than 500 episodes. Choose an episode to play.`,
        400,
      );
    while (result.nextCursor) {
      const next = await browse({ url, cursor: result.nextCursor }, cancellation, request);
      if (
        !next.items.length ||
        result.items.length + next.items.length > 500 ||
        next.nextCursor === result.nextCursor
      )
        throw new ProviderError("Invalid episode list.");
      result.items.push(...next.items);
      result.nextCursor = next.nextCursor;
    }
    if (new Set(result.items.map((row) => row.url)).size !== result.items.length)
      throw new ProviderError("The provider repeated an episode.");
    result.items.forEach((row, index) => {
      if (row.collection && row.collection.url === result.item?.url) row.collection.index = index;
    });
    return result;
  }
  return { title, browse, load };
}
export function videoEffects(provider: VideoSite, url: string, subtitleLanguage: string) {
  const { source, options } = videoSites[provider];
  return {
    title: source.get(url, options),
    delivery: source.getMedia(url, { ...options, subtitleLanguage }),
  };
}

export const {
  title: movies123Title,
  browse: browseMovies123,
  load: loadMovies123List,
} = videoCatalogue("movies123");
export const {
  title: animeSaturnTitle,
  browse: browseAnimeSaturn,
  load: loadAnimeSaturnList,
} = videoCatalogue("animesaturn");
export const {
  title: animeUnityTitle,
  browse: browseAnimeUnity,
  load: loadAnimeUnityList,
} = videoCatalogue("animeunity");
