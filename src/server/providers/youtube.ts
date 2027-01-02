import { runInNewContext } from "node:vm";

import { SourceRequestConfig, type SourceItem } from "@avoid.quest/sources";
import { Feeds } from "@avoid.quest/sources/feeds";
import { parseYouTubeUrl } from "@avoid.quest/sources/youtube";
import {
  type DirectPage,
  YouTubeDirect,
} from "@avoid.quest/sources/youtube-direct";
import { Effect } from "effect";
import { Log, Platform } from "youtubei.js";

import {
  isYouTubePlaylistUrl,
  providerPageSize as pageSize,
  youtubeMaxOffset as maxOffset,
} from "../../shared/providers";
import type {
  BrowseRequest,
  ProviderItem,
  ProviderPage,
} from "../../shared/providers";
import { runtime } from "../runtime";
import {
  label,
  ProviderError,
  providerItemId,
  withDeadline,
  withProviderItem,
} from "./http";
import { providerFailure, sourceItem } from "./source";

const hosts = new Set([
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "music.youtube.com",
  "youtu.be",
  "www.youtu.be",
]);
type Target =
  | { url: string; kind: ProviderItem["kind"] }
  | { url: string; kind: "search"; query: string };

export function youtubeChannelTitle(
  url: string | string[],
  ...titles: (string | undefined)[]
): string {
  const addresses = (typeof url === "string" ? [url] : url).map((page) => {
    const address =
      new URL(page).pathname.split("/").filter(Boolean).at(-1) ?? "YouTube";
    try {
      return decodeURIComponent(address);
    } catch {
      return address;
    }
  });
  return (
    titles.find(
      (title) =>
        title &&
        !addresses.some(
          (address) =>
            title === address && /^(?:UC[A-Za-z0-9_-]{22}|@.+)$/u.test(address)
        )
    ) ??
    titles.find((title) => !!title) ??
    label(addresses[0]) ??
    "YouTube"
  );
}

export function youtubeThumbnail(item?: SourceItem): string | undefined {
  for (const { url } of item?.images ?? []) {
    const image = URL.parse(url);
    if (
      image?.protocol === "https:" &&
      !image.port &&
      !image.username &&
      !image.password &&
      /(?:^|\.)(?:ytimg|googleusercontent|ggpht)\.com$/u.test(image.hostname)
    )
      return image.href;
  }
  return undefined;
}

function youtubeItem(value: SourceItem) {
  return {
    ...sourceItem("youtube", value),
    thumbnail: youtubeThumbnail(value),
  };
}

function searchUrl(query: string): string {
  return `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`;
}

const invalid = () =>
  new ProviderError("Enter a YouTube video, channel, or playlist URL.", 400);

const collectionTarget = (playlistId: string): Target => ({
  url: `https://www.youtube.com/playlist?list=${playlistId}`,
  kind: "collection",
});

function youtubeUrl(value: string): URL {
  if (
    value.length > 2_048 ||
    !/^https?:\/\//iu.test(value) ||
    /[\u0000-\u0020\u007f\\]/u.test(value)
  )
    throw invalid();
  try {
    const url = new URL(value);
    decodeURIComponent(url.pathname);
    if (hosts.has(url.hostname) && !url.username && !url.password && !url.port)
      return url;
  } catch {}
  throw invalid();
}

function searchTarget(query: string | null): Target {
  if (
    !query?.trim() ||
    query.length > 200 ||
    /[\u0000-\u001f\u007f]/u.test(query)
  )
    throw invalid();
  return {
    url: searchUrl(query.trim()),
    kind: "search",
    query: query.trim(),
  };
}

function target(value: string): Target {
  const { href, pathname, searchParams } = youtubeUrl(value);
  const path = pathname.replace(/\/$/u, "");
  const ref = parseYouTubeUrl(href);
  switch (ref?.kind) {
    case "playlist":
      return collectionTarget(ref.playlistId);
    case "video":
      return ref.playlistId && path === "/watch"
        ? collectionTarget(ref.playlistId)
        : {
            url: `https://www.youtube.com/watch?v=${ref.videoId}`,
            kind: "media",
          };
    case "channel":
      return {
        url: ref.url,
        kind: /\/(?:videos|shorts|streams|playlists)$/u.test(path)
          ? "collection"
          : "channel",
      };
    default:
      if (path !== "/results") throw invalid();
      return searchTarget(searchParams.get("search_query"));
  }
}

Log.setLevel(Log.Level.NONE);
Platform.shim.eval = (data) => {
  const result: unknown = runInNewContext(
    `(function () {\n${data.output}\n})()`,
    { __proto__: null },
    { microtaskMode: "afterEvaluate", timeout: 2000 }
  );
  return typeof result === "object" && result !== null
    ? { ...result }
    : undefined;
};

async function read(
  source: Target,
  offset: number,
  limit: number,
  signal?: AbortSignal
): Promise<DirectPage> {
  const cancellation = withDeadline(signal, 30_000);
  const input = source.kind === "search" ? { query: source.query } : source.url;
  return runtime
    .runPromise(
      YouTubeDirect.browse(input, { cursor: String(offset), limit }).pipe(
        Effect.updateService(SourceRequestConfig, (config) => ({
          ...config,
          timeoutMs: 30_000,
        }))
      ),
      { signal: cancellation }
    )
    .catch(providerFailure(cancellation));
}

async function channelPage(
  source: Target,
  load: typeof read,
  signal?: AbortSignal
): Promise<ProviderPage> {
  const { collection } = await load(source, 0, 1, signal).catch(
    (): DirectPage => {
      signal?.throwIfAborted();
      return { items: [] };
    }
  );
  const url = collection?.kind === "channel" ? collection.url : source.url;
  return withProviderItem("youtube", url, "channel", {
    title: youtubeChannelTitle(url, label(collection?.title)),
    thumbnail: youtubeThumbnail(collection),
    images: collection?.images,
    items: [
      ["videos", "Videos"],
      ["playlists", "Playlists"],
      ["shorts", "Shorts"],
      ["streams", "Live streams"],
    ].map(([tab, title = ""]) => ({
      id: providerItemId("youtube", `${url}/${tab}`),
      provider: "youtube",
      kind: "collection",
      title,
      url: `${url}/${tab}`,
    })),
  });
}

const tooOld = (then = "Search again.") =>
  new ProviderError(`This page is too old. ${then}`, 400);

function askedOffset({ query, url, cursor }: BrowseRequest) {
  if (
    query !== undefined &&
    (typeof query !== "string" ||
      query.length > 200 ||
      /[\u0000-\u001f\u007f]/u.test(query))
  )
    throw new ProviderError(
      "Enter a YouTube search of at most 200 characters.",
      400
    );
  if (url !== undefined && typeof url !== "string") throw invalid();
  if (
    cursor !== undefined &&
    (typeof cursor !== "string" || !/^(?:0|[1-9]\d{0,3})$/u.test(cursor))
  )
    throw tooOld();
  const offset = Number(cursor ?? "0");
  if (offset > maxOffset || offset % pageSize !== 0) throw tooOld();
  return offset;
}

function queryUrl(query: string) {
  if (/^https?:\/\//iu.test(query)) return query;
  return query.startsWith("@")
    ? `https://www.youtube.com/${encodeURIComponent(query).replace(/^%40/u, "@")}`
    : searchUrl(query);
}

async function listPage(
  source: Target,
  offset: number,
  load: typeof read,
  signal?: AbortSignal
): Promise<ProviderPage> {
  const result = await load(source, offset, pageSize, signal);
  signal?.throwIfAborted();
  const parent = result.collection;
  const items = result.items.map(youtubeItem);
  const title = source.kind === "search" ? source.query : label(parent?.title);
  const page: ProviderPage = {
    title:
      title ??
      (source.kind === "media" ? items[0]?.title : undefined) ??
      "YouTube",
    parent:
      parent?.kind === "channel"
        ? { title: parent.title, url: parent.url }
        : undefined,
    thumbnail: youtubeThumbnail(parent),
    images: parent?.images,
    subtitle: label(parent?.subtitle),
    description: label(parent?.description, 2000),
    count: result.total,
    items,
    nextCursor: offset < maxOffset ? result.nextCursor : undefined,
  };
  return source.kind === "search"
    ? page
    : withProviderItem("youtube", source.url, source.kind, page);
}

export function createYouTubeBrowser(load = read) {
  return async function browseYouTube(
    request: BrowseRequest,
    signal?: AbortSignal
  ): Promise<ProviderPage> {
    signal?.throwIfAborted();
    const offset = askedOffset(request);
    const query = request.query?.trim() ?? "";
    if (!request.url && !query) {
      if (offset) throw tooOld();
      return { title: "YouTube", items: [] };
    }
    const source = target(request.url || queryUrl(query));
    if (source.kind === "channel") {
      if (offset) throw tooOld("Open the channel again.");
      return channelPage(source, load, signal);
    }
    if (source.kind === "media" && offset) throw tooOld();
    return listPage(source, offset, load, signal);
  };
}

export const browseYouTube = createYouTubeBrowser();

export function createYouTubePlaylistLoader(load = read) {
  return async (url: string, signal?: AbortSignal): Promise<ProviderPage> => {
    signal?.throwIfAborted();
    let source = target(url);
    if (source.kind === "channel") source = target(`${source.url}/videos`);
    const section =
      source.kind === "collection" &&
      /\/(?:videos|shorts|streams)$/u.test(new URL(source.url).pathname);
    if (!isYouTubePlaylistUrl(source.url) && !section)
      throw new ProviderError(
        "Choose a YouTube playlist or channel list link.",
        400
      );
    const {
      collection,
      items: rows,
      total,
    } = await load(source, 0, 500, signal);
    signal?.throwIfAborted();
    if (!section && collection?.url !== source.url)
      throw new ProviderError("YouTube sent another list. Try again.");
    const items = rows
      .filter((item) => item.type === "media")
      .map((item, index) =>
        item.parent ? { ...item, parent: { ...item.parent, index } } : item
      );
    if (!items.length) throw new ProviderError("This playlist is empty.");
    return {
      title:
        label(collection?.title) ??
        (section ? "YouTube channel" : "YouTube playlist"),
      count: total,
      items: items.slice(0, 500).map(youtubeItem),
    };
  };
}

export const loadYouTubePlaylist = createYouTubePlaylistLoader();

const channelId = (url?: string) =>
  /\/channel\/(?<id>UC[\w-]{22})(?:\/|$)/u.exec(url ?? "")?.groups?.id;
export async function newestYouTube(
  url: string,
  signal?: AbortSignal
): Promise<ProviderItem[]> {
  let id = channelId(url);
  if (!id) {
    const channel = await browseYouTube({ url }, signal);
    id = channelId(channel.item?.url);
  }
  if (!id) return [];
  const readFeed = Feeds.list(
    `https://www.youtube.com/feeds/videos.xml?channel_id=${id}`
  );
  const page = await runtime
    .runPromise(readFeed, { signal })
    .catch(providerFailure(signal));
  return page.items
    .filter((item) => !item.url.includes("/shorts/"))
    .map(({ parent: _feed, ...item }) => youtubeItem(item));
}
