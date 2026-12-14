// @effect-diagnostics globalConsole:off globalDate:off -- Core module in plain Node code, outside the Effect runtime. Its one line prints from the origin check's promise; couch.log keeps Core's stderr as printed (app/main.ts).
import { Predicate } from "effect";
import { StreamingCommunity } from "@avoid.quest/sources/streamingcommunity";
import type { Collection, Media, SourceItem } from "@avoid.quest/sources";
import { runtime } from "./runtime";
import { providerFailure, sourceItem } from "./providers/source";
import { publicFetch } from "./public-network";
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
import {
  ProviderError,
  providerItemId,
  readProviderText,
  withProviderItem,
} from "./providers/http";

const SC_MOVED =
  "StreamingCommunity moved and Couch couldn't find its new address. Set it in Settings → Sources.";
const locale = "it";
const maximumPageBytes = 2 * 1024 * 1024;
const userAgent =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";

// Links keep working when the site moves: the same path is played from the current origin.
export function streamingCommunityLink(
  source: string,
  origin = streamingCommunityOrigin,
): string | undefined {
  const url = new URL(source);
  if (!/stream\w*unity/i.test(url.hostname)) return;
  if (!validStreamingCommunityOrigin(origin))
    throw new Error("StreamingCommunity needs a valid site address in Settings → Sources.");
  if (
    url.username ||
    url.password ||
    url.hash ||
    !/^\/(?:[a-z]{2}\/)?(?:watch\/\d+|titles\/\d+(?:-[\w-]+)?)$/.test(url.pathname) ||
    (url.search && !/^\?e=\d+$/.test(url.search))
  )
    throw new Error(
      "Paste a StreamingCommunity film or episode link. Browsing, series and season links are not supported.",
    );
  return origin + url.pathname + url.search;
}

// Pages that publish the site's current address, read only when the stored origin stops
// serving it: the telegra.ph page StreamingCommunity sends its users to, and the tracker
// VibraVid (AstraeLabs) keeps for its downloader. A candidate is kept only if it serves the site.
const addressPages = [
  "https://telegra.ph/Link-Aggiornato-StreamingCommunity-09-29",
  "https://domains-tracker.server66.workers.dev/get",
];
let checked = { origin: "", at: 0 };
// A pending check belongs to its Core's store and lifetime, never another Core's startup.
const healing = new WeakMap<object, Promise<string>>();

const array = (value: unknown) => (Array.isArray(value) ? value.filter(Predicate.isObject) : []);
const integer = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : undefined;
const clean = (value: unknown, limit = 300) =>
  typeof value === "string"
    ? value
        .replace(/[\u0000-\u001f\u007f]/g, " ")
        .trim()
        .slice(0, limit)
    : "";
const unavailable = () => new ProviderError(SC_MOVED, 502);
const changed = () => new ProviderError(SC_MOVED, 502);
const needsOrigin = () =>
  new ProviderError("StreamingCommunity needs a valid site address in Settings → Sources.", 502);

function hasInertiaPage(html: string): boolean {
  const match = /data-page="([^"]+)"/.exec(html);
  if (!match) return false;
  try {
    const decoded = match[1]!.replace(/&(?:quot|apos|lt|gt|amp|#0?39|#x27);/g, (entity) =>
      entity === "&quot;"
        ? '"'
        : entity === "&lt;"
          ? "<"
          : entity === "&gt;"
            ? ">"
            : entity === "&amp;"
              ? "&"
              : "'",
    );
    const page: unknown = JSON.parse(decoded);
    return (
      Predicate.isObject(page) &&
      typeof page.component === "string" &&
      Predicate.isObject(page.props)
    );
  } catch {
    return false;
  }
}

async function servingOrigin(
  origin: string,
  signal: AbortSignal | undefined,
  request: typeof fetch,
): Promise<string | undefined> {
  try {
    const requestSignal = AbortSignal.any([
      ...(signal ? [signal] : []),
      AbortSignal.timeout(10_000),
    ]);
    const response = await request(origin, {
      headers: { "User-Agent": userAgent },
      signal: requestSignal,
    });
    requestSignal.throwIfAborted();
    const current = new URL(response.url).origin;
    if (
      response.ok &&
      validStreamingCommunityOrigin(current) &&
      hasInertiaPage(await response.text())
    ) {
      requestSignal.throwIfAborted();
      return current;
    }
    await response.body?.cancel();
  } catch {
    signal?.throwIfAborted(); /* Not serving the site. */
  }
}

// The stored origin, healed: a moved site is followed through its redirect, and a dead one is
// replaced by the first published address that serves the site. A saved origin that still
// serves the site is kept. Each origin is checked at most every ten minutes.
export async function healStreamingCommunityOrigin(
  store: { streamingCommunityOrigin(): string; saveStreamingCommunityOrigin(origin: string): void },
  signal?: AbortSignal,
  request: typeof fetch = publicFetch,
): Promise<string> {
  signal?.throwIfAborted();
  const stored = store.streamingCommunityOrigin();
  if (checked.origin === stored && Date.now() - checked.at < 600_000)
    return Promise.resolve(stored);
  const pending = healing.get(store);
  if (pending) return pending;
  const check = (async () => {
    let found = await servingOrigin(stored, signal, request);
    for (const page of addressPages) {
      if (found) break;
      signal?.throwIfAborted();
      const requestSignal = AbortSignal.any([
        ...(signal ? [signal] : []),
        AbortSignal.timeout(10_000),
      ]);
      const text = await request(page, {
        headers: { "User-Agent": userAgent },
        signal: requestSignal,
      }).then(
        (response) => response.text(),
        () => "",
      );
      signal?.throwIfAborted();
      if (requestSignal.aborted) continue;
      for (const candidate of new Set(text.toLowerCase().match(/https:\/\/[a-z0-9.-]+/g))) {
        if (
          validStreamingCommunityOrigin(candidate) &&
          (found = await servingOrigin(candidate, signal, request))
        )
          break;
      }
    }
    // A fetch/body reader can ignore abort. Neither SQLite nor the completed-origin cache outlives Core.
    signal?.throwIfAborted();
    if (found && found !== stored) {
      store.saveStreamingCommunityOrigin(found);
      console.error(`Couch: StreamingCommunity moved from ${stored} to ${found}.`);
    }
    checked = { origin: found ?? stored, at: Date.now() };
    return checked.origin;
  })().finally(() => {
    healing.delete(store);
  });
  healing.set(store, check);
  return check;
}

const activeOriginFor = (origin: string) =>
  checked.origin && validStreamingCommunityOrigin(checked.origin) ? checked.origin : origin;

function rewriteOrigin(url: string, targetOrigin: string): string {
  const parsed = new URL(url);
  return parsed.origin === targetOrigin ? url : targetOrigin + parsed.pathname + parsed.search;
}

function rewriteItemOrigin(item: ProviderItem, targetOrigin: string): ProviderItem {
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
                    url: rewriteOrigin(item.collection.parent.url, targetOrigin),
                  },
                }
              : {}),
          },
        }
      : {}),
  };
}

function mapSeasonCollection(season: Collection, publicOrigin: string): ProviderPage {
  const seasonUrl = rewriteOrigin(season.url, publicOrigin);
  const parent = season.parent?.title
    ? { title: season.parent.title, url: rewriteOrigin(season.parent.url, publicOrigin) }
    : undefined;
  const items = (season.items ?? []).map((entry) => {
    const mapped = rewriteItemOrigin(sourceItem("streamingcommunity", entry), publicOrigin);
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

function mapTitleOrSeason(resolved: SourceItem, publicOrigin: string): ProviderPage {
  if (resolved.type === "media") {
    const movie = rewriteItemOrigin(sourceItem("streamingcommunity", resolved), publicOrigin);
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
      page,
    );
  }
  const baseUrl = rewriteOrigin(resolved.url, publicOrigin);
  const items = (resolved.items ?? []).map((entry) =>
    rewriteItemOrigin(sourceItem("streamingcommunity", entry), publicOrigin),
  );
  return withProviderItem("streamingcommunity", baseUrl, "collection", {
    title: resolved.title,
    ...(resolved.images?.[0]?.url ? { thumbnail: resolved.images[0].url } : {}),
    ...(resolved.description ? { description: resolved.description } : {}),
    ...(resolved.subtitle ? { subtitle: resolved.subtitle } : {}),
    items,
  });
}

export async function streamingCommunityWatchContext(
  value: string,
  signal?: AbortSignal,
): Promise<{ title: string; titleUrl: string; seasonUrl?: string; episodeId?: number }> {
  signal?.throwIfAborted();
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new ProviderError("Choose a StreamingCommunity watch link.", 400);
  }
  const match = /^\/(?:[a-z]{2}\/)?watch\/(\d+)$/.exec(url.pathname);
  if (
    !validStreamingCommunityOrigin(url.origin) ||
    url.username ||
    url.password ||
    url.hash ||
    !match ||
    value.length > 2048 ||
    (url.search && !/^\?e=\d+$/.test(url.search))
  )
    throw new ProviderError("Choose a StreamingCommunity watch link.", 400);
  const read = StreamingCommunity.StreamingCommunity.use((site) =>
    site.get(url.href, { servers: [activeOriginFor(url.origin)], locale }),
  );
  const resolved = await runtime
    .runPromise(read, { signal })
    .catch(providerFailure(signal, SC_MOVED));
  if (resolved.type !== "media") throw changed();
  if (resolved.kind === "movie") {
    const titleUrl = resolved.parent?.url ? rewriteOrigin(resolved.parent.url, url.origin) : "";
    if (!titleUrl) throw changed();
    return { title: resolved.title, titleUrl };
  }
  const episodeId = integer(Number(new URL(resolved.url).searchParams.get("e")));
  const seasonUrl = resolved.parent?.url ? rewriteOrigin(resolved.parent.url, url.origin) : "";
  const titleUrl = seasonUrl.replace(/\/season-\d+$/, "");
  const title = resolved.subtitle || resolved.title;
  if (!episodeId || !seasonUrl || titleUrl === seasonUrl || !title) throw changed();
  return { title, titleUrl, seasonUrl, episodeId };
}

const cataloguePath =
  /^\/(?:[a-z]{2}\/)?(?:archive|search|browse\/genre|titles\/\d+(?:-[\w-]*)?(?:\/season-\d+)?)$/;
const listPath = /^\/(?:[a-z]{2}\/)?(?:archive|search|browse\/genre)$/;
const allowedParameter = /^[a-z_[\]]{1,20}$/;
// The site's archive form has two multi-selects. Only public filters follow domain moves.
const archiveFilter =
  /^(?:g|search|sort|order|type|year|score|views|service|quality|age|(?:country|genre)(?:\[\])?)$/;

function catalogueTarget(value: string, cursor?: string): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new ProviderError("Use a StreamingCommunity catalogue or title link.", 400);
  }
  if (
    url.protocol !== "https:" ||
    !isStreamingCommunityHost(url.hostname) ||
    url.username ||
    url.password ||
    value.length > 2048 ||
    /[\u0000-\u001f\u007f]/.test(value) ||
    !cataloguePath.test(url.pathname)
  )
    throw new ProviderError("Use a StreamingCommunity catalogue or title link.", 400);
  const page = cursor === undefined ? 1 : integer(Number(cursor) || 0);
  if (page === undefined || page > 9999)
    throw new ProviderError("This catalogue page is out of range.", 400);
  const archive = url.pathname.endsWith("/archive");
  const query = new URLSearchParams();
  for (const [key, entry] of url.searchParams.entries()) {
    if (archive && !archiveFilter.test(key)) continue;
    if (key === "page" || !allowedParameter.test(key) || key.length + entry.length > 300) continue;
    if (archive && key.endsWith("[]")) query.append(key, entry);
    else query.set(key, entry);
  }
  if (page > 1) query.set("page", String(page));
  url.search = query.size ? `?${query}` : "";
  return url;
}

export async function streamingCommunityBrowse(
  request: BrowseRequest,
  origin = streamingCommunityOrigin,
  signal?: AbortSignal,
): Promise<ProviderPage> {
  signal?.throwIfAborted();
  if (!validStreamingCommunityOrigin(origin)) throw needsOrigin();
  const query = request.url ? undefined : clean(request.query, 200);
  if (!request.url && request.query !== undefined && !query)
    throw new ProviderError("Search StreamingCommunity with some text.", 400);
  if (!request.url || listPath.test(URL.parse(request.url)?.pathname ?? "")) {
    const target = catalogueTarget(request.url ?? `${origin}/${locale}/archive`, request.cursor);
    const search = target.pathname.endsWith("/search")
      ? clean(target.searchParams.get("q"), 200)
      : query;
    if (target.pathname.endsWith("/search") && !search)
      throw new ProviderError("Enter a search term.", 400);
    const options = { servers: [origin], locale, cursor: request.cursor };
    const read = StreamingCommunity.StreamingCommunity.use((site) =>
      search && !request.url ? site.search(search, options) : site.list(target.href, options),
    );
    const data = await runtime
      .runPromise(read, { signal })
      .catch(providerFailure(signal, SC_MOVED));
    const genre = clean(target.searchParams.get("g"), 100);
    const result = {
      title: search ? search : genre ? `Genre: ${genre}` : "Catalogue",
      items: data.items.map((row) => sourceItem("streamingcommunity", row)),
      nextCursor: data.nextCursor,
    };
    target.searchParams.delete("page");
    target.hash = "";
    return request.url
      ? withProviderItem("streamingcommunity", target.href, "collection", result)
      : result;
  }
  if (/^https:\/\/[^/]+\/(?:[a-z]{2}\/)?watch\/\d+/.test(request.url)) {
    const context = await streamingCommunityWatchContext(request.url, signal);
    const page = await streamingCommunityBrowse(
      { url: context.seasonUrl ?? context.titleUrl },
      origin,
      signal,
    );
    const item = context.episodeId
      ? page.items.find(
          (entry) => new URL(entry.url).searchParams.get("e") === String(context.episodeId),
        )
      : page.item;
    if (!item || item.kind !== "media")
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
  const target = catalogueTarget(request.url, request.cursor);
  const read = StreamingCommunity.StreamingCommunity.use((site) =>
    site.get(target.href, { servers: [origin], locale }),
  );
  const resolved = await runtime
    .runPromise(read, { signal })
    .catch(providerFailure(signal, SC_MOVED));
  return mapTitleOrSeason(resolved, origin);
}

export async function streamingCommunityPreview(
  id: number,
  origin = streamingCommunityOrigin,
  signal?: AbortSignal,
  fetchPage: typeof fetch = publicFetch,
): Promise<StreamingCommunityPreview> {
  signal?.throwIfAborted();
  if (!Number.isSafeInteger(id) || id <= 0 || id > 99999999)
    throw new ProviderError("Choose a StreamingCommunity title.", 400);
  if (!validStreamingCommunityOrigin(origin)) throw needsOrigin();
  const targetOrigin = activeOriginFor(origin);
  const requestSignal = AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(15_000)]);
  let response: Response;
  try {
    response = await fetchPage(new URL(`${targetOrigin}/api/titles/preview/${id}`), {
      method: "POST",
      credentials: "omit",
      redirect: "error",
      signal: requestSignal,
      headers: {
        "User-Agent": userAgent,
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      body: "{}",
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw unavailable();
  }
  if (!response.ok) {
    await response.body?.cancel();
    throw new ProviderError(
      response.status === 404
        ? "StreamingCommunity does not have this page."
        : "StreamingCommunity didn't load this page. Check its site address in Settings → Sources.",
      response.status === 404 ? 404 : 502,
    );
  }
  const body = await readProviderText(
    response,
    maximumPageBytes,
    requestSignal,
    new ProviderError("StreamingCommunity returned too much data.", 502),
    unavailable(),
  ).catch((error) => {
    signal?.throwIfAborted();
    if (error instanceof ProviderError) throw error;
    throw unavailable();
  });
  let data: unknown;
  try {
    data = JSON.parse(body);
  } catch {
    throw changed();
  }
  const kind =
    Predicate.isObject(data) && data.type === "movie"
      ? "movie"
      : Predicate.isObject(data) && data.type === "tv"
        ? "series"
        : undefined;
  if (!kind || !Predicate.isObject(data) || integer(data.id) !== id) throw changed();
  const year = clean(data.release_date ?? data.last_air_date, 10).slice(0, 4);
  const runtime =
    typeof data.runtime === "number" && data.runtime > 0 && data.runtime < 1440
      ? data.runtime
      : undefined;
  const seasonsCount = kind === "series" ? integer(data.seasons_count) : undefined;
  const poster =
    array(data.images).find((entry) => entry.type === "poster") ??
    array(data.images).find((entry) => entry.type === "cover");
  const filename = clean(poster?.filename, 200);
  const thumbnail = /^[\w-]+\.[a-z0-9]{2,5}$/i.test(filename)
    ? `https://cdn.${new URL(origin).hostname}/images/${filename}`
    : undefined;
  return {
    id,
    kind,
    genres: array(data.genres)
      .map((row) => clean(row.name, 80))
      .filter(Boolean)
      .slice(0, 12),
    ...(year ? { year } : {}),
    ...(clean(data.quality, 20) ? { quality: clean(data.quality, 20) } : {}),
    ...(runtime ? { runtime } : {}),
    ...(seasonsCount ? { seasonsCount } : {}),
    ...(clean(data.plot, 2000) ? { plot: clean(data.plot, 2000) } : {}),
    ...(thumbnail ? { thumbnail } : {}),
  };
}

// Saved source lists keep their captured origin in their items; their pages load
// from the current origin.
export async function streamingCommunityList(
  value: string,
  signal?: AbortSignal,
): Promise<ProviderPage> {
  signal?.throwIfAborted();
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new ProviderError("Choose a StreamingCommunity film, series or season to save.", 400);
  }
  const season = /^\/(?:[a-z]{2}\/)?titles\/(\d+)(?:-[\w-]*)?\/season-(\d{1,3})$/.exec(
    url.pathname,
  );
  const title = /^\/(?:[a-z]{2}\/)?titles\/(\d+)(?:-[\w-]*)?$/.exec(url.pathname);
  if (
    url.protocol !== "https:" ||
    !isStreamingCommunityHost(url.hostname) ||
    url.username ||
    url.password ||
    value.length > 2048 ||
    (!season && !title)
  )
    throw new ProviderError("Choose a StreamingCommunity film, series or season to save.", 400);
  const server = activeOriginFor(url.origin);
  const read = StreamingCommunity.StreamingCommunity.use((site) =>
    site.get(catalogueTarget(url.href).href, { servers: [server], locale }),
  );
  const resolved = await runtime
    .runPromise(read, { signal })
    .catch(providerFailure(signal, SC_MOVED));
  if (resolved.type === "media") {
    const movie = rewriteItemOrigin(
      sourceItem("streamingcommunity", resolved as Media),
      url.origin,
    );
    return { title: movie.title, items: [movie] };
  }
  if (season || resolved.kind === "season") return mapSeasonCollection(resolved, url.origin);
  const items: ProviderItem[] = [];
  for (const entry of resolved.items ?? []) {
    signal?.throwIfAborted();
    const read = StreamingCommunity.StreamingCommunity.use((site) =>
      site.get(entry.url, { servers: [server], locale }),
    );
    const seasonResolved = await runtime
      .runPromise(read, { signal })
      .catch(providerFailure(signal, SC_MOVED));
    if (seasonResolved.type === "collection")
      items.push(...mapSeasonCollection(seasonResolved, url.origin).items);
    if (items.length > 500)
      throw new ProviderError(
        "This series has more than 500 episodes. Save one season at a time instead.",
        400,
      );
  }
  if (!items.length)
    throw new ProviderError(
      "This series has no playable episodes. Open it in StreamingCommunity to check availability.",
      404,
    );
  return { title: resolved.title, items };
}
