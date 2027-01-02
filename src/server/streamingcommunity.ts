import { isSourceError, SourceRequestConfig } from "@avoid.quest/sources";
import type { Collection, SourceItem } from "@avoid.quest/sources";
import { StreamingCommunity } from "@avoid.quest/sources/streamingcommunity";
import { Effect } from "effect";
import { FetchHttpClient } from "effect/http";

import type {
  BrowseRequest,
  ProviderItem,
  ProviderPage,
  StreamingCommunityPreview,
} from "../shared/providers";
import {
  isStreamingCommunityHost,
  streamingCommunityOrigin,
  validStreamingCommunityOrigin,
} from "../shared/streamingcommunity";
import { logFailure } from "./log";
import {
  ProviderError,
  providerItemId,
  withDeadline,
  withProviderItem,
} from "./providers/http";
import { providerFailure, sourceItem } from "./providers/source";
import { publicFetch } from "./public-network";
import { runtime } from "./runtime";

const SC_MOVED =
  "StreamingCommunity moved and Couch couldn't find its new address. Set it in Settings → Sources.";
const locale = "it";

export function streamingCommunityLink(
  source: string,
  origin = streamingCommunityOrigin
): string | undefined {
  const url = new URL(source);
  if (!/stream\w*unity/iu.test(url.hostname)) return;
  if (!validStreamingCommunityOrigin(origin))
    throw new Error(
      "StreamingCommunity needs a valid site address in Settings → Sources."
    );
  if (
    url.username ||
    url.password ||
    url.hash ||
    !/^\/(?:[a-z]{2}\/)?(?:watch\/\d+|titles\/\d+(?:-[\w-]+)?)$/u.test(
      url.pathname
    ) ||
    (url.search && !/^\?e=\d+$/u.test(url.search))
  )
    throw new Error(
      "Paste a StreamingCommunity film or episode link. Browsing, series and season links are not supported."
    );
  return origin + url.pathname + url.search;
}

let checked = { origin: "", at: 0 };
const healing = new WeakMap<object, Promise<string>>();

const integer = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0
    ? value
    : undefined;
const clean = (value: unknown, limit = 300) =>
  typeof value === "string"
    ? value
        .replace(/[\u0000-\u001f\u007f]/gu, " ")
        .trim()
        .slice(0, limit)
    : "";
const changed = () => new ProviderError(SC_MOVED, 502);
const previewFailure =
  (signal?: AbortSignal) =>
  (error: unknown): never => {
    signal?.throwIfAborted();
    if (isSourceError(error)) {
      if (error._tag === "NotFound" && error.status === 404)
        throw new ProviderError(
          "StreamingCommunity does not have this page.",
          404
        );
      if (error._tag === "Upstream" && error.maxBytes !== undefined)
        throw new ProviderError(
          "StreamingCommunity sent something Couch can't read. Try again.",
          502
        );
      if (
        error._tag === "RateLimited" ||
        error._tag === "Upstream" ||
        (error._tag === "NotFound" && error.status !== undefined) ||
        (error._tag === "Blocked" && error.status !== undefined)
      )
        throw new ProviderError(
          "StreamingCommunity didn't load this page. Check its site address in Settings → Sources.",
          502
        );
    }
    throw changed();
  };
const needsOrigin = () =>
  new ProviderError(
    "StreamingCommunity needs a valid site address in Settings → Sources.",
    502
  );

export async function healStreamingCommunityOrigin(
  store: {
    streamingCommunityOrigin(): string;
    saveStreamingCommunityOrigin(origin: string): void;
  },
  signal?: AbortSignal,
  request: typeof fetch = publicFetch
): Promise<string> {
  signal?.throwIfAborted();
  const stored = store.streamingCommunityOrigin();
  if (checked.origin === stored && Date.now() - checked.at < 600_000)
    return stored;
  const pending = healing.get(store);
  if (pending) return pending;
  const origin = StreamingCommunity.origin({ servers: [stored] });
  const check = runtime
    .runPromise(Effect.provideService(origin, FetchHttpClient.Fetch, request), {
      signal,
    })
    .then(
      (found) => (validStreamingCommunityOrigin(found) ? found : stored),
      () => stored
    )
    .then((found) => {
      signal?.throwIfAborted();
      if (found !== stored) {
        store.saveStreamingCommunityOrigin(found);
        logFailure(
          `Couch: StreamingCommunity moved from ${stored} to ${found}.`
        );
      }
      checked = { origin: found, at: Date.now() };
      return found;
    })
    .finally(() => {
      healing.delete(store);
    });
  healing.set(store, check);
  return check;
}

const activeOriginFor = (origin: string) =>
  checked.origin && validStreamingCommunityOrigin(checked.origin)
    ? checked.origin
    : origin;

function rewriteOrigin(url: string, targetOrigin: string): string {
  const parsed = new URL(url);
  return parsed.origin === targetOrigin
    ? url
    : targetOrigin + parsed.pathname + parsed.search;
}

function rewriteItemOrigin(
  item: ProviderItem,
  targetOrigin: string
): ProviderItem {
  const url = rewriteOrigin(item.url, targetOrigin);
  return {
    ...item,
    id: providerItemId("streamingcommunity", url),
    url,
    ...(item.collection
      ? {
          collection: {
            ...item.collection,
            url: rewriteOrigin(item.collection.url, targetOrigin),
            ...(item.collection.parent
              ? {
                  parent: {
                    ...item.collection.parent,
                    url: rewriteOrigin(
                      item.collection.parent.url,
                      targetOrigin
                    ),
                  },
                }
              : {}),
          },
        }
      : {}),
  };
}

function mapSeasonCollection(
  season: Collection,
  publicOrigin: string
): ProviderPage {
  const seasonUrl = rewriteOrigin(season.url, publicOrigin);
  const parent = season.parent?.title
    ? {
        title: season.parent.title,
        url: rewriteOrigin(season.parent.url, publicOrigin),
      }
    : undefined;
  const items = (season.items ?? []).map((entry) => {
    const mapped = rewriteItemOrigin(
      sourceItem("streamingcommunity", entry),
      publicOrigin
    );
    return {
      ...mapped,
      collection: {
        title: season.title,
        url: seasonUrl,
        ...(parent ? { parent } : {}),
      },
    };
  });
  return {
    title: season.title,
    ...(parent ? { parent } : {}),
    ...(season.images?.[0]?.url ? { thumbnail: season.images[0].url } : {}),
    ...(season.description ? { description: season.description } : {}),
    ...(season.subtitle ? { subtitle: season.subtitle } : {}),
    items,
  };
}

function mapTitleOrSeason(
  resolved: SourceItem,
  publicOrigin: string
): ProviderPage {
  if (resolved.type === "media") {
    const movie = rewriteItemOrigin(
      sourceItem("streamingcommunity", resolved),
      publicOrigin
    );
    return withProviderItem("streamingcommunity", movie.url, "media", {
      title: movie.title,
      items: [movie],
    });
  }
  if (resolved.kind === "season") {
    const page = mapSeasonCollection(resolved, publicOrigin);
    return withProviderItem(
      "streamingcommunity",
      rewriteOrigin(resolved.url, publicOrigin),
      "collection",
      page
    );
  }
  const baseUrl = rewriteOrigin(resolved.url, publicOrigin);
  const items = (resolved.items ?? []).map((entry) =>
    rewriteItemOrigin(sourceItem("streamingcommunity", entry), publicOrigin)
  );
  return withProviderItem("streamingcommunity", baseUrl, "collection", {
    title: resolved.title,
    ...(resolved.images?.[0]?.url ? { thumbnail: resolved.images[0].url } : {}),
    ...(resolved.description ? { description: resolved.description } : {}),
    ...(resolved.subtitle ? { subtitle: resolved.subtitle } : {}),
    items,
  });
}

function watchUrl(value: string): URL {
  const url = URL.parse(value);
  if (
    !url ||
    !validStreamingCommunityOrigin(url.origin) ||
    url.username ||
    url.password ||
    url.hash ||
    !/^\/(?:[a-z]{2}\/)?watch\/\d+$/u.test(url.pathname) ||
    value.length > 2048 ||
    (url.search && !/^\?e=\d+$/u.test(url.search))
  )
    throw new ProviderError("Choose a StreamingCommunity watch link.", 400);
  return url;
}

export async function streamingCommunityWatchContext(
  value: string,
  signal?: AbortSignal
): Promise<{
  title: string;
  titleUrl: string;
  seasonUrl?: string;
  episodeId?: number;
}> {
  signal?.throwIfAborted();
  const url = watchUrl(value);
  const read = StreamingCommunity.get(url.href, {
    servers: [activeOriginFor(url.origin)],
    locale,
  });
  const resolved = await runtime
    .runPromise(read, { signal })
    .catch(providerFailure(signal, SC_MOVED));
  if (resolved.type !== "media") throw changed();
  const parentUrl = resolved.parent?.url
    ? rewriteOrigin(resolved.parent.url, url.origin)
    : "";
  if (!parentUrl) throw changed();
  if (resolved.kind === "movie")
    return { title: resolved.title, titleUrl: parentUrl };
  const episodeId = integer(
    Number(new URL(resolved.url).searchParams.get("e"))
  );
  const titleUrl = parentUrl.replace(/\/season-\d+$/u, "");
  const title = resolved.subtitle || resolved.title;
  if (!episodeId || titleUrl === parentUrl || !title) throw changed();
  return { title, titleUrl, seasonUrl: parentUrl, episodeId };
}

const cataloguePath =
  /^\/(?:[a-z]{2}\/)?(?:archive|search|browse\/genre|titles\/\d+(?:-[\w-]*)?(?:\/season-\d+)?)$/u;
const listPath = /^\/(?:[a-z]{2}\/)?(?:archive|search|browse\/genre)$/u;
const allowedParameter = /^[a-z_[\]]{1,20}$/u;
const archiveFilter =
  /^(?:g|search|sort|order|type|year|score|views|service|quality|age|(?:country|genre)(?:\[\])?)$/u;

function catalogueUrl(value: string): URL {
  const url = URL.parse(value);
  if (
    url?.protocol !== "https:" ||
    !isStreamingCommunityHost(url.hostname) ||
    url.username ||
    url.password ||
    value.length > 2048 ||
    /[\u0000-\u001f\u007f]/u.test(value) ||
    !cataloguePath.test(url.pathname)
  )
    throw new ProviderError(
      "Use a StreamingCommunity catalogue or title link.",
      400
    );
  return url;
}

function catalogueTarget(value: string, cursor?: string): URL {
  const url = catalogueUrl(value);
  const page = cursor === undefined ? 1 : integer(Number(cursor) || 0);
  if (page === undefined || page > 9999)
    throw new ProviderError("There are no more pages.", 400);
  const isArchive = url.pathname.endsWith("/archive");
  const query = new URLSearchParams();
  for (const [key, entry] of url.searchParams.entries()) {
    if (
      (isArchive && !archiveFilter.test(key)) ||
      key === "page" ||
      !allowedParameter.test(key) ||
      key.length + entry.length > 300
    )
      continue;
    if (isArchive && key.endsWith("[]")) query.append(key, entry);
    else query.set(key, entry);
  }
  if (page > 1) query.set("page", String(page));
  url.search = query.size ? `?${query}` : "";
  return url;
}

async function cataloguePage(
  { url, cursor }: BrowseRequest,
  query: string | undefined,
  origin: string,
  signal?: AbortSignal
): Promise<ProviderPage> {
  const target = catalogueTarget(url ?? `${origin}/${locale}/archive`, cursor);
  const isSearch = target.pathname.endsWith("/search");
  const search = isSearch ? clean(target.searchParams.get("q"), 200) : query;
  if (isSearch && !search) throw new ProviderError("Enter a search term.", 400);
  const options = { servers: [origin], locale, cursor };
  const read =
    search && !url
      ? StreamingCommunity.search(search, options)
      : StreamingCommunity.list(target.href, options);
  const data = await runtime
    .runPromise(read, { signal })
    .catch(providerFailure(signal, SC_MOVED));
  const genre = clean(target.searchParams.get("g"), 100);
  const result = {
    title: search || (genre ? `Genre: ${genre}` : "Catalogue"),
    items: data.items.map((row) => sourceItem("streamingcommunity", row)),
    nextCursor: data.nextCursor,
  };
  if (!url) return result;
  target.searchParams.delete("page");
  target.hash = "";
  return withProviderItem(
    "streamingcommunity",
    target.href,
    "collection",
    result
  );
}

async function titlePage(
  url: string,
  cursor: string | undefined,
  origin: string,
  signal?: AbortSignal
): Promise<ProviderPage> {
  const target = catalogueTarget(url, cursor);
  const read = StreamingCommunity.get(target.href, {
    servers: [origin],
    locale,
  });
  const resolved = await runtime
    .runPromise(read, { signal })
    .catch(providerFailure(signal, SC_MOVED));
  return mapTitleOrSeason(resolved, origin);
}

async function watchPage(
  url: string,
  origin: string,
  signal?: AbortSignal
): Promise<ProviderPage> {
  const { seasonUrl, titleUrl, episodeId } =
    await streamingCommunityWatchContext(url, signal);
  const page = await titlePage(
    seasonUrl ?? titleUrl,
    undefined,
    origin,
    signal
  );
  const item = episodeId
    ? page.items.find(
        (entry) =>
          new URL(entry.url).searchParams.get("e") === String(episodeId)
      )
    : page.item;
  if (item?.kind !== "media")
    throw new ProviderError("This episode is no longer available.", 404);
  return {
    item,
    title: item.title,
    thumbnail: item.thumbnail,
    description: item.description,
    subtitle: item.subtitle,
    parent: item.collection,
    items: [item],
  };
}

export async function streamingCommunityBrowse(
  request: BrowseRequest,
  origin = streamingCommunityOrigin,
  signal?: AbortSignal
): Promise<ProviderPage> {
  signal?.throwIfAborted();
  if (!validStreamingCommunityOrigin(origin)) throw needsOrigin();
  const { url, cursor } = request;
  const query = url ? undefined : clean(request.query, 200);
  if (!url && request.query !== undefined && !query)
    throw new ProviderError("Search StreamingCommunity with some text.", 400);
  if (!url || listPath.test(URL.parse(url)?.pathname ?? ""))
    return cataloguePage(request, query, origin, signal);
  return /^https:\/\/[^/]+\/(?:[a-z]{2}\/)?watch\/\d+/u.test(url)
    ? watchPage(url, origin, signal)
    : titlePage(url, cursor, origin, signal);
}

export async function streamingCommunityPreview(
  id: number,
  origin = streamingCommunityOrigin,
  signal?: AbortSignal
): Promise<StreamingCommunityPreview> {
  signal?.throwIfAborted();
  if (!Number.isSafeInteger(id) || id <= 0 || id > 99999999)
    throw new ProviderError("Choose a StreamingCommunity title.", 400);
  if (!validStreamingCommunityOrigin(origin)) throw needsOrigin();
  const read = StreamingCommunity.getPreview(id, {
    servers: [activeOriginFor(origin)],
    locale,
  }).pipe(
    Effect.updateService(SourceRequestConfig, (config) => ({
      ...config,
      maxBytes: 2 * 1024 * 1024,
    }))
  );
  const {
    kind,
    genres,
    year,
    quality,
    runtimeMin,
    seasonsCount,
    plot,
    thumbnail,
  } = await runtime
    .runPromise(read, { signal: withDeadline(signal, 15_000) })
    .catch(previewFailure(signal));
  return {
    id,
    kind,
    genres: [...genres],
    ...(year ? { year } : {}),
    ...(quality ? { quality } : {}),
    ...(runtimeMin ? { runtime: runtimeMin } : {}),
    ...(seasonsCount ? { seasonsCount } : {}),
    ...(plot ? { plot } : {}),
    ...(thumbnail ? { thumbnail } : {}),
  };
}

export async function streamingCommunityList(
  value: string,
  signal?: AbortSignal
): Promise<ProviderPage> {
  signal?.throwIfAborted();
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new ProviderError(
      "Choose a StreamingCommunity film, series or season to save.",
      400
    );
  }
  const season =
    /^\/(?:[a-z]{2}\/)?titles\/\d+(?:-[\w-]*)?\/season-\d{1,3}$/u.exec(
      url.pathname
    );
  const title = /^\/(?:[a-z]{2}\/)?titles\/\d+(?:-[\w-]*)?$/u.exec(
    url.pathname
  );
  if (
    url.protocol !== "https:" ||
    !isStreamingCommunityHost(url.hostname) ||
    url.username ||
    url.password ||
    value.length > 2048 ||
    (!season && !title)
  )
    throw new ProviderError(
      "Choose a StreamingCommunity film, series or season to save.",
      400
    );
  const server = activeOriginFor(url.origin);
  const read = StreamingCommunity.get(catalogueTarget(url.href).href, {
    servers: [server],
    locale,
  });
  const resolved = await runtime
    .runPromise(read, { signal })
    .catch(providerFailure(signal, SC_MOVED));
  if (resolved.type === "media") {
    const movie = rewriteItemOrigin(
      sourceItem("streamingcommunity", resolved),
      url.origin
    );
    return { title: movie.title, items: [movie] };
  }
  if (season || resolved.kind === "season")
    return mapSeasonCollection(resolved, url.origin);
  const items: ProviderItem[] = [];
  for (const entry of resolved.items ?? []) {
    signal?.throwIfAborted();
    const readSeason = StreamingCommunity.get(entry.url, {
      servers: [server],
      locale,
    });
    // oxlint-disable-next-line no-await-in-loop -- asks the website for one season at a time
    const seasonResolved = await runtime
      .runPromise(readSeason, { signal })
      .catch(providerFailure(signal, SC_MOVED));
    if (seasonResolved.type === "collection")
      items.push(...mapSeasonCollection(seasonResolved, url.origin).items);
    if (items.length > 500)
      throw new ProviderError(
        "This series has more than 500 episodes. Save one season at a time instead.",
        400
      );
  }
  if (!items.length)
    throw new ProviderError(
      "This series has no playable episodes. Open it in StreamingCommunity to check availability.",
      404
    );
  return { title: resolved.title, items };
}
