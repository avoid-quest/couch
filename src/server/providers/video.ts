import type { SourceItem } from "@avoid.quest/sources";
import { AnimeSaturn } from "@avoid.quest/sources/animesaturn";
import { AnimeUnity } from "@avoid.quest/sources/animeunity";
import { Movies123 } from "@avoid.quest/sources/movies123";
import { Effect } from "effect";

import { animeSaturnPageUrl } from "../../shared/animesaturn";
import { animeUnityPageUrl } from "../../shared/animeunity";
import { movies123PageUrl, movies123SiteOrigin } from "../../shared/movies123";
import type { BrowseRequest, ProviderPage } from "../../shared/providers";
import { ProviderError, withDeadline } from "./http";
import { readSource, sourceItem, sourcePage } from "./source";

export type VideoSite = "animeunity" | "animesaturn" | "movies123";
const videoSites = {
  animeunity: {
    source: AnimeUnity,
    page: animeUnityPageUrl,
    chunk: 120,
    options: {},
  },
  animesaturn: {
    source: AnimeSaturn,
    page: animeSaturnPageUrl,
    chunk: 50,
    options: {},
  },
  movies123: {
    source: Movies123,
    page: movies123PageUrl,
    chunk: 0,
    options: { servers: [movies123SiteOrigin] },
  },
};

function videoCatalogue(provider: VideoSite) {
  const { source, page, chunk, options } = videoSites[provider];
  const title = async (url: string, signal?: AbortSignal) => {
    const target = page(url);
    if (!target) throw new ProviderError(`Choose a ${source.name} title.`, 400);
    const read = source.get(target.href, options);
    const value = await readSource(read, signal);
    return { item: sourceItem(provider, value) };
  };

  const itemsOf = (rows: readonly SourceItem[]) =>
    rows.map((row) => sourceItem(provider, row));

  async function catalogue(
    { url, cursor }: BrowseRequest,
    query: string | undefined,
    signal?: AbortSignal
  ): Promise<ProviderPage> {
    const params = { ...options, cursor };
    const result = await readSource(
      query
        ? source.search(query, params)
        : source.list(url || undefined, params),
      signal
    );
    const name =
      provider === "movies123"
        ? `${source.name} · ${url?.includes("/tv-series") ? "TV Series" : "Movies"}`
        : source.name;
    return {
      title: query ? `${source.name}: ${query}` : name,
      items: itemsOf(result.items),
      nextCursor: result.nextCursor,
    };
  }

  async function laterEpisodes(
    url: string,
    cursor: string,
    signal?: AbortSignal
  ): Promise<ProviderPage> {
    const result = await readSource(
      source.list(url, { ...options, cursor }),
      signal
    );
    const items = itemsOf(result.items);
    return {
      title: items[0]?.collection?.title,
      items,
      nextCursor: result.nextCursor,
    };
  }

  async function titlePage(
    url: string,
    signal?: AbortSignal
  ): Promise<ProviderPage> {
    const value = await readSource(source.get(url, options), signal);
    const result = sourcePage(provider, value);
    const count = result.count ?? 0;
    if (chunk && count > chunk) {
      const cursorOf = (index: number) =>
        String(provider === "animeunity" ? index * chunk + 1 : index);
      result.nextCursor = cursorOf(1);
      result.lastCursor = cursorOf(Math.ceil(count / chunk) - 1);
    }
    return result;
  }

  const isEpisodeCursor = (url: string, cursor: string) =>
    !!chunk &&
    source.parseUrl(url)?.shape === "collection" &&
    (provider !== "animeunity" || (Number(cursor) - 1) % chunk === 0);

  async function browse(
    request: BrowseRequest,
    signal?: AbortSignal
  ): Promise<ProviderPage> {
    const query = request.query?.trim();
    const { cursor } = request;
    const url = request.url && page(request.url);
    if (
      query &&
      (query.length < 2 ||
        query.length > 200 ||
        /[\u0000-\u001f\u007f]/u.test(query))
    )
      throw new ProviderError(
        `Search ${source.name} with 2 to 200 characters.`,
        400
      );
    if (cursor !== undefined && !/^(?:0|[1-9]\d{0,5})$/u.test(cursor))
      throw new ProviderError("This page is too old. Search again.", 400);
    if (!url || query) return catalogue(request, query, signal);
    if (cursor !== undefined && !isEpisodeCursor(url.href, cursor))
      throw new ProviderError("This page is too old. Open it again.", 400);
    const start = provider === "animeunity" ? 1 : 0;
    return cursor && Number(cursor) > start
      ? laterEpisodes(url.href, cursor, signal)
      : titlePage(url.href, signal);
  }

  async function load(
    url: string,
    signal?: AbortSignal
  ): Promise<ProviderPage> {
    if (!page(url))
      throw new ProviderError(`Choose a ${source.name} title to queue.`, 400);
    const cancellation = withDeadline(signal, 30_000);
    const result = await browse({ url }, cancellation);
    if ((result.count ?? 0) > 500)
      throw new ProviderError(
        `This ${source.name} title has more than 500 episodes. Choose an episode to play.`,
        400
      );
    while (result.nextCursor) {
      // oxlint-disable-next-line no-await-in-loop -- each page names the next
      const next = await browse(
        { url, cursor: result.nextCursor },
        cancellation
      );
      if (
        !next.items.length ||
        result.items.length + next.items.length > 500 ||
        next.nextCursor === result.nextCursor
      )
        throw new ProviderError(
          "The website sent something Couch can't read. Try again."
        );
      result.items.push(...next.items);
      result.nextCursor = next.nextCursor;
    }
    if (
      new Set(result.items.map((row) => row.url)).size !== result.items.length
    )
      throw new ProviderError(
        "The website sent something Couch can't read. Try again."
      );
    for (const [index, row] of result.items.entries())
      if (row.collection && row.collection.url === result.item?.url)
        row.collection.index = index;
    return result;
  }
  return { title, browse, load };
}
export function videoEffects(
  provider: VideoSite,
  url: string,
  subtitleLanguage: string
) {
  const { source, options } = videoSites[provider];
  return Effect.all([
    source.get(url, options),
    source.getMedia(url, { ...options, subtitleLanguage }),
  ]);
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
