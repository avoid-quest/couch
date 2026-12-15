import type { Page, SourceItem } from "@avoid.quest/sources";
import { parseYouTubeUrl, YouTube } from "@avoid.quest/sources/youtube";
import { withDeadline } from "./http";
import { runtime } from "../runtime";
import { providerFailure, sourceItem } from "./source";
import {
  isYouTubePlaylistUrl,
  providerPageSize as pageSize,
  youtubeMaxOffset as maxOffset,
} from "../../shared/providers";
import type { BrowseRequest, ProviderItem, ProviderPage } from "../../shared/providers";
import { label, ProviderError, withProviderItem } from "./http";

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

async function read(
  source: Target,
  offset: number,
  limit: number,
  signal?: AbortSignal,
): Promise<Page<SourceItem>> {
  const cancellation = withDeadline(signal, 30_000);
  const options = { cursor: String(offset), limit };
  return runtime
    .runPromise(
      YouTube.YouTube.use((youtube) =>
        source.kind === "search"
          ? youtube.search(source.query, options)
          : youtube.list(source.url, options),
      ),
      { signal: cancellation },
    )
    .catch(providerFailure(cancellation));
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
      throw new ProviderError("Invalid YouTube page. Start a new search.", 400);
    const offset = Number(request.cursor ?? "0");
    if (offset > maxOffset || offset % pageSize !== 0)
      throw new ProviderError("Invalid YouTube page. Start a new search.", 400);
    const query = request.query?.trim() ?? "";
    if (!request.url && !query) {
      if (offset) throw new ProviderError("Invalid YouTube page. Start a new search.", 400);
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
    if (source.kind === "channel" && offset)
      throw new ProviderError("Invalid YouTube page. Open a channel section first.", 400);
    if (source.kind === "media" && offset)
      throw new ProviderError("Invalid YouTube page. Start a new search.", 400);
    const result = await load(source, offset, pageSize, signal);
    signal?.throwIfAborted();
    const parent = result.collection;
    const items = result.items.map(youtubeItem);
    // A channel is saved under its canonical URL, whichever alias opened it.
    const url = source.kind === "channel" && parent?.kind === "channel" ? parent.url : source.url;
    const title =
      source.kind === "search"
        ? source.query
        : source.kind === "channel"
          ? youtubeChannelTitle(url, label(parent?.title))
          : label(parent?.title);
    const page: ProviderPage = {
      title: title ?? (source.kind === "media" ? items[0]?.title : undefined) ?? "YouTube",
      parent:
        parent?.kind === "channel" && source.kind !== "channel"
          ? { title: parent.title, url: parent.url }
          : undefined,
      thumbnail: youtubeThumbnail(parent),
      subtitle: label(parent?.subtitle),
      description: label(parent?.description, 2000),
      count: result.total,
      items,
      nextCursor: offset < maxOffset ? result.nextCursor : undefined,
    };
    return source.kind === "search" ? page : withProviderItem("youtube", url, source.kind, page);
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
    const { collection, items, total } = await load(source, 0, 500, signal);
    signal?.throwIfAborted();
    if (!section && collection?.url !== source.url)
      throw new ProviderError("YouTube returned a different playlist.");
    // Kit keeps each entry's playlist position, so a gap is a video YouTube hides.
    if (
      items.some((item, index) => item.type !== "media" || (item.parent?.index ?? index) !== index)
    )
      throw new ProviderError(
        "Some videos in this playlist are unavailable. Add the available videos individually.",
      );
    if (!section && total !== undefined && Math.min(total, 500) !== Math.min(items.length, 500))
      throw new ProviderError(
        "YouTube returned an incomplete playlist. Try again or add individual videos.",
      );
    if (!items.length) throw new ProviderError("This playlist is empty.");
    return {
      title: label(collection?.title) ?? (section ? "YouTube channel" : "YouTube playlist"),
      count: total,
      items: items.slice(0, 500).map(youtubeItem),
    };
  };
}

export const loadYouTubePlaylist = createYouTubePlaylistLoader();
