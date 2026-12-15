import { ExtractionError, UnavailableError } from "./media-errors";
import { fetchHlsMaster } from "./kit-video-transport";
import type { WebMediaSource } from "./web-media";
import { buildKitWebMedia, mediaUrl, type VideoDeliveryOptions } from "./kit-video-media";
import { catalogueTransport, htmlLabel, readProviderText, withDeadline } from "./providers/http";
import { inspectYouTube, resolveYouTube } from "./youtube-playback";
import { parseYouTubeUrl } from "@avoid.quest/sources/youtube";
import { Parser } from "htmlparser2";
import { extractStreamsFromHtml } from "@avoid.quest/sources";

// A link no Kit source, YouTube or page scan plays. Trying again won't help, so it is lasting.
const unsupported = () => new UnavailableError("This website isn't supported.");
// The page didn't answer this time (no connection, the deadline, a server error), so trying again may play it.
const unanswered = () => new ExtractionError("The website did not respond. Try again shortly.");

type Options = VideoDeliveryOptions & { signal: AbortSignal; vp9: boolean };

async function pageStream(
  source: string,
  caller: AbortSignal | undefined,
): Promise<WebMediaSource | { youtube: string } | undefined> {
  const signal = withDeadline(caller, 6000);
  const tooLarge = new Error("Page too large.");
  let read = false;
  try {
    const response = await catalogueTransport.fetch(source, {
      signal,
      credentials: "omit",
      redirect: "error",
    });
    if (response.status >= 500 || response.status === 429) {
      await response.body?.cancel();
      throw unanswered();
    }
    const type = response.headers.get("content-type") ?? "";
    // An HLS playlist is named by its Content-Type or by a .m3u8 path (RFC 8216 §4).
    const hls = /mpegurl/i.test(type) || /\.m3u8$/i.test(new URL(source).pathname);
    if (!response.ok || !type.includes("text/html")) {
      await response.body?.cancel();
      if (response.ok && (hls || /^(?:audio|video)\//i.test(type)))
        return { source, publicNetwork: true, audioOnly: /^audio\//i.test(type), hls };
      return;
    }
    const html = await readProviderText(response, 2 * 1024 * 1024, signal, tooLarge);
    read = true;
    // Only actual players count. Ignore trailers in social metadata, scripts and comments.
    const players: string[] = [];
    const embeds = new Set<string>();
    const parser = new Parser({
      onopentag(name, attrs) {
        if (name === "audio" || name === "video" || name === "source")
          players.push(html.slice(parser.startIndex, parser.endIndex + 1));
        if (name !== "iframe" || !attrs.src) return;
        const frame = URL.parse(attrs.src, response.url || source);
        if (!frame?.pathname.startsWith("/embed/")) return;
        if (frame.hostname === "www.youtube-nocookie.com") frame.hostname = "www.youtube.com";
        const ref = parseYouTubeUrl(frame.href);
        if (ref?.kind === "video") embeds.add(ref.url);
      },
    });
    parser.end(html);
    if (!players.length && embeds.size === 1) return { youtube: [...embeds][0]! };
    if (!players.length || embeds.size) return;
    const candidates = extractStreamsFromHtml(players.join("\n"), response.url || source).filter(
      (entry) =>
        entry.kind === "stream" &&
        entry.protocol !== "dash" &&
        /\.(?:mp3|m4a|aac|ogg|flac|mp4|webm|mov|m3u8)$/i.test(new URL(entry.url).pathname),
    );
    if (candidates.length !== 1) return;
    const candidate = candidates[0]!;
    const url = mediaUrl(candidate.url);
    const audioOnly = /\.(?:mp3|m4a|aac|ogg|flac)$/i.test(new URL(url).pathname);
    const title = htmlLabel(/<title\b[^>]*>([^<]+)<\/title>/i.exec(html)?.[1]);
    return {
      source: url,
      publicNetwork: true,
      audioOnly,
      hls: candidate.protocol === "hls",
      ...(title ? { metadata: { title } } : {}),
    };
  } catch (error) {
    caller?.throwIfAborted();
    if (error instanceof ExtractionError) throw error;
    // A page already read, a page too large, and publicFetch's refusals (a redirect, a non-public
    // address, both TypeErrors) stay the same on another try.
    if (read || error === tooLarge || error instanceof TypeError) return;
    throw unanswered();
  }
}

export async function resolveOtherSite(source: string, options: Options): Promise<WebMediaSource> {
  const { signal } = options;
  const stream = await pageStream(source, signal);
  if (stream && "youtube" in stream) return resolveYouTube(stream.youtube, options);
  if (stream?.hls) {
    const guarded = ((input: RequestInfo | URL, init?: RequestInit) =>
      catalogueTransport.fetch(input, {
        ...init,
        credentials: "omit",
        redirect: "error",
      })) as typeof fetch;
    const manifest = await fetchHlsMaster(
      stream.source,
      stream.headers ?? {},
      guarded,
      withDeadline(signal, 6000),
      false,
    ).catch((error) => {
      signal.throwIfAborted();
      if (error instanceof UnavailableError) throw error;
      return undefined;
    });
    if (manifest) {
      const built = buildKitWebMedia({
        extractor: "other",
        url: stream.source,
        manifest,
        headers: stream.headers,
        metadata: stream.metadata,
        quality: options.quality,
        subtitleLanguage: options.subtitleLanguage,
        playbackId: options.playbackId,
        output: options.output,
      });
      return stream.audioOnly && !built.audioOnly ? { ...built, audioOnly: true } : built;
    }
  }
  if (stream) return stream;
  throw unsupported();
}

export async function inspectOtherSite(source: string, signal?: AbortSignal) {
  const page = await pageStream(source, signal);
  if (page && "youtube" in page) return inspectYouTube(page.youtube, signal);
  if (page) return page.metadata ?? {};
  throw unsupported();
}
