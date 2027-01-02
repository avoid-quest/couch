import { constVoid } from "effect/Function";

import { newestPart } from "../../shared/newest-list";
import {
  bandcampFanUrl,
  isProviderId,
  mediaIdentity,
  publishes,
  type ProviderId,
  type ProviderItem,
  type ProviderPage,
} from "../../shared/providers";
import { streamingCommunityOrigin as defaultStreamingCommunityOrigin } from "../../shared/streamingcommunity";
import { ControllerError } from "../devices";
import { ExtractionError } from "../media-errors";
import { methodNotAllowed } from "../messages";
import type { Latest } from "../newest";
import { openSaved } from "../saved-order";
import {
  streamingCommunityBrowse,
  streamingCommunityList,
  streamingCommunityPreview,
} from "../streamingcommunity";
import { browseArchives, loadArchiveList } from "./archives";
import { browseBandcamp, loadBandcampAlbum } from "./bandcamp";
import {
  browseBandcampFan,
  loadBandcampFan,
  startBandcampFan,
  type FanListRest,
} from "./bandcamp-fans";
import { createFavorites } from "./favorites";
import { pageItemId, ProviderError, withDeadline } from "./http";
import { browseMixcloud, loadMixcloudList } from "./mixcloud";
import { createPages, type Adapter } from "./pages";
import { browseRaiPlay, loadRaiPlayProgramme } from "./raiplay";
import { browseSoundCloud, loadSoundCloudList } from "./soundcloud";
import { browseSpotify, loadSpotifyList } from "./spotify";
import { browseTwitch, liveTwitchChannels } from "./twitch";
import {
  browseAnimeSaturn,
  browseAnimeUnity,
  browseMovies123,
  loadAnimeSaturnList,
  loadAnimeUnityList,
  loadMovies123List,
} from "./video";
import { browseYouTube, loadYouTubePlaylist, newestYouTube } from "./youtube";

const adapters = (
  streamingCommunityOrigin: () => Promise<string>
): Record<ProviderId, Adapter> => ({
  youtube: browseYouTube,
  twitch: browseTwitch,
  raiplay: browseRaiPlay,
  bandcamp: (request, signal) =>
    request.url && bandcampFanUrl(request.url)
      ? browseBandcampFan(request.url, request.cursor, signal)
      : browseBandcamp(request, signal),
  soundcloud: browseSoundCloud,
  streamingcommunity: async (request, signal) =>
    streamingCommunityBrowse(request, await streamingCommunityOrigin(), signal),
  movies123: browseMovies123,
  animesaturn: browseAnimeSaturn,
  animeunity: browseAnimeUnity,
  mixcloud: browseMixcloud,
  archives: browseArchives,
  spotify: browseSpotify,
});
const newestTime = 15_000;

export async function loadProviderList(
  provider: ProviderId,
  url: string,
  signal?: AbortSignal
): Promise<ProviderPage> {
  if (provider === "soundcloud") return loadSoundCloudList(url, signal);
  if (provider === "spotify") return loadSpotifyList({ url }, signal);
  if (provider === "youtube") return loadYouTubePlaylist(url, signal);
  if (provider === "bandcamp")
    return bandcampFanUrl(url)
      ? loadBandcampFan(url, signal)
      : loadBandcampAlbum(url, signal);
  if (provider === "raiplay") return loadRaiPlayProgramme(url, signal);
  if (provider === "streamingcommunity")
    return streamingCommunityList(url, signal);
  if (provider === "movies123") return loadMovies123List(url, signal);
  if (provider === "animesaturn") return loadAnimeSaturnList(url, signal);
  if (provider === "animeunity") return loadAnimeUnityList(url, signal);
  if (provider === "mixcloud") return loadMixcloudList(url, signal);
  if (provider === "archives") return loadArchiveList(url, signal);
  const page = await browseTwitch({ url }, signal);
  const items = page.items.filter((item) => item.kind === "media");
  if (!items.length)
    throw new ProviderError("Couch can't play this Twitch list.", 404);
  return { ...page, items };
}

export function startProviderList(
  provider: ProviderId,
  url: string,
  signal?: AbortSignal
): Promise<ProviderPage & { more?: Promise<FanListRest> }> {
  if (provider === "bandcamp" && bandcampFanUrl(url))
    return startBandcampFan(url, signal);
  return loadProviderList(provider, url, signal);
}

const finishedMedia = (items: ProviderItem[]) =>
  items.filter((item) => item.kind === "media" && !item.live);

function askedPage(params: URLSearchParams) {
  const query = params.get("q")?.trim() ?? "";
  const url = params.get("url")?.trim() ?? "";
  const cursor = params.get("cursor") ?? "";
  if (
    query.length > 200 ||
    url.length > 4096 ||
    cursor.length > 4096 ||
    [query, url, cursor].some((value) => /[\u0000-\u001f\u007f]/u.test(value))
  )
    throw new ProviderError("This search is too long.", 400);
  return { query, url, cursor };
}

function failed(error: unknown) {
  if (error instanceof ProviderError || error instanceof ControllerError)
    return Response.json({ error: error.message }, { status: error.status });
  const message =
    error instanceof ExtractionError
      ? error.message
      : error instanceof DOMException && error.name === "TimeoutError"
        ? "The website took too long to answer. Try again."
        : "Couch couldn't load this. Try again.";
  return Response.json({ error: message }, { status: 502 });
}

export function createProviders({
  databasePath,
  onChange = constVoid,
  streamingCommunityOrigin = () =>
    Promise.resolve(defaultStreamingCommunityOrigin),
  browse = adapters(streamingCommunityOrigin),
  liveChannels = liveTwitchChannels,
}: {
  databasePath: string;
  onChange?: () => void;
  streamingCommunityOrigin?: () => Promise<string>;
  browse?: Record<ProviderId, Adapter>;
  liveChannels?: typeof liveTwitchChannels;
}) {
  const db = openSaved(databasePath);
  const shutdown = new AbortController();
  const assertOpen = () => {
    if (shutdown.signal.aborted)
      throw new ProviderError("The provider catalog is closing.", 503);
  };
  const pages = createPages(browse, shutdown.signal);
  const saved = createFavorites({
    db,
    shutdown: shutdown.signal,
    assertOpen,
    onChange,
    liveChannels,
  });

  let feedsRestUntil = 0;
  const feed = async (
    url: string,
    signal: AbortSignal
  ): Promise<ProviderItem[]> => {
    try {
      return await newestYouTube(url, withDeadline(signal, newestTime));
    } catch (error) {
      signal.throwIfAborted();
      const isGone = error instanceof ProviderError && error.status === 404;
      if (!isGone) feedsRestUntil = Date.now() + 60 * 60_000;
      return [];
    }
  };

  async function answerPreview(request: Request, id: number) {
    if (request.method !== "GET") return methodNotAllowed("GET");
    return Response.json(
      await streamingCommunityPreview(
        id,
        await streamingCommunityOrigin(),
        AbortSignal.any([request.signal, shutdown.signal])
      )
    );
  }

  async function answerItems(
    request: Request,
    provider: ProviderId,
    params: URLSearchParams,
    authorize: () => void
  ) {
    if (request.method !== "GET") return methodNotAllowed("GET");
    const asked = askedPage(params);
    const { query, url, cursor } = asked;
    const cached = pages.cached(provider, asked);
    if (cached) {
      saved.normalizeChannel(provider, url, cached);
      return Response.json(cached);
    }
    const track =
      provider === "soundcloud" && url && !query && !cursor
        ? pages.cachedItem(url)
        : undefined;
    if (track)
      return Response.json({ title: track.title, item: track, items: [track] });
    const page = await pages.read(
      provider,
      asked,
      AbortSignal.any([request.signal, shutdown.signal])
    );
    authorize();
    saved.normalizeChannel(provider, url, page);
    return Response.json(page);
  }

  return {
    take: saved.take,
    cachedItem: pages.cachedItem,
    publishers: () =>
      saved
        .favorites()
        .filter(publishes)
        .map((page) => ({ ...page, id: pageItemId(page.provider, page.url) })),
    async latest(
      this: void,
      { provider, url }: ProviderItem,
      signal: AbortSignal
    ): Promise<Latest> {
      const page = (address: string) =>
        browse[provider]({ url: address }, withDeadline(signal, newestTime));
      if (provider === "youtube") {
        const dated =
          feedsRestUntil > Date.now() ? [] : await feed(url, signal);
        if (dated.length) return { items: dated, isWhole: false };
        const videos = await page(`${url}/videos`);
        return { items: finishedMedia(videos.items), isWhole: false };
      }
      const all = await page(url);
      const isSeries =
        provider === "raiplay" || provider === "streamingcommunity";
      const part = isSeries ? newestPart(all) : undefined;
      const list = part ? await page(part.url) : all;
      const { items, nextCursor } =
        provider === "raiplay" && part && list.nextCursor
          ? await loadRaiPlayProgramme(
              part.url,
              withDeadline(signal, newestTime)
            ).catch(() => list)
          : list;
      const latest = provider === "bandcamp" ? items : finishedMedia(items);
      return {
        items:
          provider === "streamingcommunity"
            ? latest
                .map((item) => ({
                  ...item,
                  id: mediaIdentity(item.url) ?? item.id,
                }))
                .toReversed()
            : latest,
        isWhole: !nextCursor,
      };
    },
    async handle(request: Request, authorize = constVoid): Promise<Response> {
      const { pathname, searchParams } = new URL(request.url);
      try {
        assertOpen();
        const favorite = await saved.answer(request, pathname, authorize);
        if (favorite) return favorite;
        const title =
          /^\/api\/providers\/streamingcommunity\/titles\/(?<id>\d{1,8})$/u.exec(
            pathname
          )?.groups?.id;
        if (title) return await answerPreview(request, Number(title));
        const provider = /^\/api\/providers\/(?<provider>\w+)\/items$/u.exec(
          pathname
        )?.groups?.provider;
        if (!isProviderId(provider))
          return Response.json({ error: "Not found." }, { status: 404 });
        return await answerItems(request, provider, searchParams, authorize);
      } catch (error) {
        return failed(error);
      }
    },
    close() {
      if (shutdown.signal.aborted) return;
      shutdown.abort();
      pages.clear();
      db.close();
    },
  };
}
