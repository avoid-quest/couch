import { SourceRequestConfig, type SourceItem } from "@avoid.quest/sources";
import { Feeds } from "@avoid.quest/sources/feeds";
import { parseYouTubeUrl } from "@avoid.quest/sources/youtube";
import { type DirectPage, YouTubeDirect } from "@avoid.quest/sources/youtube-direct";
import { runInNewContext } from "node:vm";
import { Effect } from "effect";
import { Log, Platform } from "youtubei.js";
import { runtime } from "../runtime";
import { providerFailure, sourceItem } from "./source";
import {
  isYouTubePlaylistUrl,
  providerPageSize as pageSize,
  youtubeMaxOffset as maxOffset,
} from "../../shared/providers";
import type { BrowseRequest, ProviderItem, ProviderPage } from "../../shared/providers";
import { label, ProviderError, providerItemId, withDeadline, withProviderItem } from "./http";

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

// Keep a chosen name, but replace an address fallback when a human name is known.
export function youtubeChannelTitle(
  url: string | string[],
  ...titles: (string | undefined)[]
): string {
  const addresses = (typeof url === "string" ? [url] : url).map((url) => {
    const address = new URL(url).pathname.split("/").filter(Boolean).at(-1) ?? "YouTube";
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
          (address) => title === address && /^(?:UC[A-Za-z0-9_-]{22}|@.+)$/.test(address),
        ),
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
      /(^|\.)(ytimg|googleusercontent|ggpht)\.com$/.test(image.hostname)
    )
      return image.href;
  }
  return undefined;
}

function youtubeItem(value: SourceItem) {
  return { ...sourceItem("youtube", value), thumbnail: youtubeThumbnail(value) };
}

function searchUrl(query: string): string {
  return `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`;
}

function target(value: string): Target {
  const invalid = () => new ProviderError("Enter a YouTube video, channel, or playlist URL.", 400);
  if (value.length > 2_048 || !/^https?:\/\//i.test(value) || /[\u0000-\u0020\u007f\\]/.test(value))
    throw invalid();
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw invalid();
  }
  if (!hosts.has(parsed.hostname) || parsed.username || parsed.password || parsed.port)
    throw invalid();
  const path = parsed.pathname.replace(/\/$/, "");
  try {
    decodeURIComponent(path);
  } catch {
    throw invalid();
  }
  const ref = parseYouTubeUrl(parsed.href);
  if (ref?.kind === "playlist" || (ref?.kind === "video" && ref.playlistId && path === "/watch"))
    return { url: `https://www.youtube.com/playlist?list=${ref.playlistId}`, kind: "collection" };
  if (ref?.kind === "video")
    return { url: `https://www.youtube.com/watch?v=${ref.videoId}`, kind: "media" };
  if (ref?.kind === "channel")
    return {
      url: ref.url,
      kind: /\/(?:videos|shorts|streams|playlists)$/.test(path) ? "collection" : "channel",
    };
  const query = parsed.searchParams.get("search_query");
  if (
    path === "/results" &&
    query?.trim() &&
    query.length <= 200 &&
    !/[\u0000-\u001f\u007f]/.test(query)
  )
    return { url: searchUrl(query.trim()), kind: "search", query: query.trim() };
  throw invalid();
}

// Keep SDK diagnostics out of the application log. They can contain private search text.
Log.setLevel(Log.Level.NONE);
// Age-restricted videos play through YouTube's embedded player, whose stream URL carries a challenge
// that only the player script solves. youtubei.js runs that script through the app's evaluator: here a
// fresh V8 context with no Couch globals and a 2 s limit.
Platform.shim.eval = (data) => {
  const result: unknown = runInNewContext(
    `(function () {\n${data.output}\n})()`,
    Object.create(null),
    // Promise jobs the script queues run inside the 2 s limit too.
    { microtaskMode: "afterEvaluate", timeout: 2000 },
  );
  return typeof result === "object" && result !== null ? { ...result } : undefined;
};

async function read(
  source: Target,
  offset: number,
  limit: number,
  signal?: AbortSignal,
): Promise<DirectPage> {
  const cancellation = withDeadline(signal, 30_000);
  const input = source.kind === "search" ? { query: source.query } : source.url;
  return runtime
    .runPromise(
      YouTubeDirect.browse(input, { cursor: String(offset), limit }).pipe(
        // YouTube's requests share the read's 30 s deadline, not Core's 12 s per request.
        Effect.updateService(SourceRequestConfig, (config) => ({ ...config, timeoutMs: 30_000 })),
      ),
      { signal: cancellation },
    )
    .catch(providerFailure(cancellation));
}

async function channelPage(
  source: Target,
  load: typeof read,
  signal?: AbortSignal,
): Promise<ProviderPage> {
  const { collection } = await load(source, 0, 1, signal).catch((): DirectPage => {
    signal?.throwIfAborted();
    return { items: [] };
  });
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
    ].map(([tab, title]) => ({
      id: providerItemId("youtube", `${url}/${tab}`),
      provider: "youtube",
      kind: "collection",
      title: title!,
      url: `${url}/${tab}`,
    })),
  });
}

export function createYouTubeBrowser(load = read) {
  return async function browseYouTube(
    request: BrowseRequest,
    signal?: AbortSignal,
  ): Promise<ProviderPage> {
    signal?.throwIfAborted();
    if (
      request.query !== undefined &&
      (typeof request.query !== "string" ||
        request.query.length > 200 ||
        /[\u0000-\u001f\u007f]/.test(request.query))
    )
      throw new ProviderError("Enter a YouTube search of at most 200 characters.", 400);
    if (request.url !== undefined && typeof request.url !== "string")
      throw new ProviderError("Enter a YouTube video, channel, or playlist URL.", 400);
    if (
      request.cursor !== undefined &&
      (typeof request.cursor !== "string" || !/^(?:0|[1-9]\d{0,3})$/.test(request.cursor))
    )
      throw new ProviderError("This page is too old. Search again.", 400);
    const offset = Number(request.cursor ?? "0");
    if (offset > maxOffset || offset % pageSize !== 0)
      throw new ProviderError("This page is too old. Search again.", 400);
    const query = request.query?.trim() ?? "";
    if (!request.url && !query) {
      if (offset) throw new ProviderError("This page is too old. Search again.", 400);
      return { title: "YouTube", items: [] };
    }
    const source = target(
      request.url ||
        (/^https?:\/\//i.test(query)
          ? query
          : query.startsWith("@")
            ? `https://www.youtube.com/${encodeURIComponent(query).replace(/^%40/, "@")}`
            : searchUrl(query)),
    );
    if (source.kind === "channel") {
      if (offset) throw new ProviderError("This page is too old. Open the channel again.", 400);
      return channelPage(source, load, signal);
    }
    if (source.kind === "media" && offset)
      throw new ProviderError("This page is too old. Search again.", 400);
    const result = await load(source, offset, pageSize, signal);
    signal?.throwIfAborted();
    const parent = result.collection;
    const items = result.items.map(youtubeItem);
    const title = source.kind === "search" ? source.query : label(parent?.title);
    const page: ProviderPage = {
      title: title ?? (source.kind === "media" ? items[0]?.title : undefined) ?? "YouTube",
      parent: parent?.kind === "channel" ? { title: parent.title, url: parent.url } : undefined,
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
      /\/(?:videos|shorts|streams)$/.test(new URL(source.url).pathname);
    if (!isYouTubePlaylistUrl(source.url) && !section)
      throw new ProviderError("Choose a YouTube playlist or channel list link.", 400);
    const { collection, items: rows, total } = await load(source, 0, 500, signal);
    signal?.throwIfAborted();
    if (!section && collection?.url !== source.url)
      throw new ProviderError("YouTube sent another list. Try again.");
    // Nearly every list has videos that are gone: YouTube counts them in its total and leaves them out. The others
    // close ranks, as the list goes on from an item's place in it (continuation.ts).
    const items = rows
      .filter((item) => item.type === "media")
      .map((item, index) => (item.parent ? { ...item, parent: { ...item.parent, index } } : item));
    if (!items.length) throw new ProviderError("This playlist is empty.");
    return {
      title: label(collection?.title) ?? (section ? "YouTube channel" : "YouTube playlist"),
      count: total,
      items: items.slice(0, 500).map(youtubeItem),
    };
  };
}

export const loadYouTubePlaylist = createYouTubePlaylistLoader();

const channelId = (url?: string) => /\/channel\/(UC[\w-]{22})(?:\/|$)/.exec(url ?? "")?.[1];
/**
 * A channel's latest videos with their dates, which its page only tells roughly: one small request to its feed, and
 * one before it for a channel known only by its handle. Shorts stay out, as in its Videos.
 */
export async function newestYouTube(url: string, signal?: AbortSignal): Promise<ProviderItem[]> {
  const id = channelId(url) ?? channelId((await browseYouTube({ url }, signal)).item?.url);
  if (!id) return [];
  const read = Feeds.list(`https://www.youtube.com/feeds/videos.xml?channel_id=${id}`);
  const page = await runtime.runPromise(read, { signal }).catch(providerFailure(signal));
  return page.items
    .filter((item) => !item.url.includes("/shorts/"))
    .map(({ parent: _feed, ...item }) => youtubeItem(item));
}
