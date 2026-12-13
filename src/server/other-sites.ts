import { UnavailableError } from "./media-errors";
import { mediaCreator } from "./media-creator";
import { publicFetch } from "./public-network";
import type { ExternalSubtitle, VideoQuality, VideoQualityLabels } from "../shared/protocol";
import { fetchHlsMaster, MAX_HLS_MANIFEST_BYTES } from "./kit-video-transport";
import { resolveWithYtDlp, runYtDlp, type YtDlpOptions } from "./yt-dlp";
import { logMediaResolution } from "./media-diagnostics";
import { storyboardPreview } from "./playback-preview";
import { vttPreview } from "./preview-manifest";
import { hlsPreview } from "./hls-preview";
import type { WebMediaMetadata, WebMediaSource } from "./web-media";
import {
  buildKitWebMedia,
  formatSubtitles,
  mediaUrl,
  normalizeQuality,
  rejectHlsDrm,
  sanitizeHeaders,
  sanitizeMetadata,
  sizeLabel,
  type VideoDeliveryOptions,
} from "./kit-video-media";
import { htmlLabel, readProviderText } from "./providers/http";
import { inspectYouTube, resolveYouTube } from "./youtube-playback";
import { parseYouTubeUrl } from "@avoid.quest/sources/youtube";
import { Parser } from "htmlparser2";
import { extractStreamsFromHtml } from "@avoid.quest/sources";

type Metadata = Record<string, unknown>;
const object = (value: unknown): value is Metadata =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function selectedSource(info: Metadata): string {
  if (info.has_drm === true)
    throw new UnavailableError("This item requires DRM playback, which is not supported.");
  if (
    info.protocol !== undefined &&
    !["http", "https", "m3u8", "m3u8_native"].includes(String(info.protocol))
  )
    throw new Error("This website's media transport is not supported yet.");
  return mediaUrl(info.url);
}

function parseInfo(output: string): Metadata {
  let info: unknown;
  try {
    info = JSON.parse(output);
  } catch {
    throw new Error("yt-dlp returned invalid media information. Update yt-dlp and try again.");
  }
  if (!object(info)) throw new Error("yt-dlp returned invalid media information.");
  if (info._type === "playlist" || info._type === "multi_video" || info.entries !== undefined)
    throw new Error("Open a specific video or track. Webpage playlists are not supported yet.");
  return info;
}

function publicMetadata(info: Metadata): WebMediaMetadata {
  let endless: boolean | undefined;
  if (typeof info.is_live === "boolean") endless = info.is_live;
  else if (info.live_status === "is_live") endless = true;
  else if (["not_live", "was_live", "post_live", "is_upcoming"].includes(String(info.live_status)))
    endless = false;
  return sanitizeMetadata({
    creator: mediaCreator(info),
    title: typeof info.title === "string" ? info.title : undefined,
    thumbnail: typeof info.thumbnail === "string" ? info.thumbnail : undefined,
    duration: typeof info.duration === "number" ? info.duration : undefined,
    endless,
  });
}

// yt-dlp drops the formats it sees are DRM, but Vimeo's FairPlay keys show only in its media playlists.
async function rejectDrm(info: Metadata, signal?: AbortSignal) {
  const stream = (Array.isArray(info.requested_formats) ? info.requested_formats : [info]).find(
    (stream) => object(stream) && String(stream.protocol).startsWith("m3u8"),
  );
  if (!stream) return;
  const timeout = AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(5000)]);
  const playlist = await publicFetch(mediaUrl(stream.url), { signal: timeout })
    .then((response) =>
      readProviderText(response, MAX_HLS_MANIFEST_BYTES, timeout, new Error("Playlist too large.")),
    )
    .catch(() => "");
  signal?.throwIfAborted();
  rejectHlsDrm(playlist);
}

export function parseMedia(info: Metadata, subtitleLanguage: string): WebMediaSource {
  if (info.has_drm === true)
    throw new UnavailableError("This item requires DRM playback, which is not supported.");
  const selected = info.requested_formats === undefined ? [info] : info.requested_formats;
  if (
    !Array.isArray(selected) ||
    !selected.length ||
    selected.length > 2 ||
    !selected.every(object)
  )
    throw new Error("The website returned an unsupported combination of media streams.");
  let source: string;
  let audioSource: string | undefined;
  let hlsSelection: WebMediaSource["hlsSelection"];
  const subtitles = sourceSubtitles(info, subtitleLanguage);
  let hlsMaxHeight: number | undefined;
  if (selected.length === 1) {
    const stream = selected[0]!;
    source = selectedSource(stream);
    // An HLS master lets each Device adapt to its link and Core's sound read an audio-only
    // rendition. The chosen variant's height stays the cap, so a
    // variant without a height plays on its own.
    // Redirected YouTube pages and Dailymotion can refuse the master even
    // when the selected variant plays. Keep the extractor’s chosen URL.
    if (
      info.extractor !== "youtube" &&
      info.extractor !== "dailymotion" &&
      String(stream.protocol).startsWith("m3u8") &&
      stream.vcodec !== "none" &&
      typeof stream.manifest_url === "string" &&
      stream.manifest_url !== stream.url &&
      typeof stream.height === "number" &&
      stream.height > 0
    ) {
      source = mediaUrl(stream.manifest_url);
      hlsMaxHeight = stream.height;
    }
  } else {
    const video = selected.find((stream) => stream.vcodec !== "none");
    const audio = selected.find((stream) => stream.vcodec === "none" && stream.acodec !== "none");
    if (!video || !audio)
      throw new Error("The website returned an unsupported combination of media streams.");
    source = selectedSource(video);
    audioSource = selectedSource(audio);
    // hls.js plays an HLS master's picture, sound and subtitles together; an <audio> can't play its sound rendition.
    if (
      [video, audio].every((stream) => String(stream.protocol).startsWith("m3u8")) &&
      typeof video.manifest_url === "string" &&
      video.manifest_url === audio.manifest_url
    ) {
      // Preserve YouTube's selected quality and original audio in its master,
      // which also offers other qualities and dubbed languages.
      if (info.extractor === "youtube") {
        const bandwidth = Math.ceil(
          (Number(video.tbr ?? 0) + Number(audio.tbr ?? audio.abr ?? 0)) * 1000,
        );
        hlsSelection = {
          video: source,
          audio: audioSource,
          bandwidth: Number.isSafeInteger(bandwidth) && bandwidth > 0 ? bandwidth : 1,
        };
      } else {
        // The chosen variant's height caps the master, as for one selected stream.
        if (typeof video.height === "number" && video.height > 0) hlsMaxHeight = video.height;
      }
      source = mediaUrl(video.manifest_url);
      audioSource = undefined;
    }
  }
  const metadata = publicMetadata(info);
  const video = selected.find((stream) => stream.vcodec !== "none");
  const hls =
    video && String(video.protocol).startsWith("m3u8")
      ? hlsPreview(
          video.manifest_url ?? source,
          undefined,
          typeof video.manifest_url === "string" && video.manifest_url !== video.url
            ? { url: String(video.url) }
            : undefined,
        )
      : undefined;
  const preview =
    info.is_live === true || info.live_status === "is_live"
      ? undefined
      : (storyboardPreview(info) ??
        vttPreview(
          (Array.isArray(info.thumbnails) ? info.thumbnails : []).find(
            (t) => object(t) && typeof t.url === "string" && /\.vtt(?:[?#]|$)/i.test(t.url),
          )?.url,
        ) ??
        hls);
  return {
    source,
    ...(String((video ?? selected[0]!).protocol).startsWith("m3u8") ? { hls: true } : {}),
    ...(preview ? { preview } : {}),
    ...(audioSource ? { audioSource } : {}),
    ...(hlsSelection ? { hlsSelection } : {}),
    ...(hlsMaxHeight ? { hlsMaxHeight } : {}),
    ...(selected.length === 1 && selected[0]!.vcodec === "none" ? { audioOnly: true } : {}),
    ...(subtitles.length ? { subtitles } : {}),
    ...(Object.keys(metadata).length ? { metadata } : {}),
  };
}

function sourceSubtitles(info: Metadata, preferred: string): ExternalSubtitle[] {
  if (!object(info.requested_subtitles)) return [];
  const tracks = Object.entries(info.requested_subtitles).flatMap(([language, subtitle]) => {
    if (
      !object(subtitle) ||
      typeof subtitle.url !== "string" ||
      !["vtt", "srt"].includes(String(subtitle.ext)) ||
      String(subtitle.protocol).startsWith("m3u8")
    )
      return [];
    return [
      {
        url: subtitle.url,
        label: typeof subtitle.name === "string" ? subtitle.name : undefined,
        language,
      },
    ];
  });
  return formatSubtitles(tracks, preferred, typeof info.language === "string" ? info.language : "");
}

// Devices play progressive files and HLS; none plays DASH (#644 ticket 6: Shaka only if a source needs it)
// or a websocket stream (TwitCasting's ws-main).
const playable = "[protocol!*=dash][protocol!=websocket_frag]";

function formatSize(format: Metadata) {
  const height = Number(format.height);
  return height > 0 ? height : undefined;
}

// A cap ranks by height within the preferred language. Best keeps the
// extractor's quality order. The format actually selected wins for this choice.
export function videoQualities(
  info: Metadata,
  current: Exclude<VideoQuality, "auto">,
): VideoQualityLabels | undefined {
  const all = (Array.isArray(info.formats) ? info.formats : []).filter(object);
  const sound = all.some((format) => format.vcodec === "none" && format.acodec !== "none");
  const formats = all.flatMap((format) => {
    const protocol = String(format.protocol);
    if (format.vcodec === "none" || protocol.includes("dash") || protocol === "websocket_frag")
      return [];
    if (!sound && format.acodec === "none") return [];
    const size = formatSize(format);
    const rank = [format.preference, format.language_preference, format.quality].map((value) =>
      typeof value === "number" ? value : -1,
    );
    // yt-dlp's res: the smaller of the known sides.
    const res = Math.min(...[format.height, format.width].map(Number).filter((side) => side > 0));
    return size ? [{ size, res, fps: Number(format.fps) || 0, rank }] : [];
  });
  if (!formats.length) return undefined;
  const after = (a: number[], b: number[]) => b.map((value, i) => value - a[i]!).find(Boolean) ?? 0;
  const labels: VideoQualityLabels = {};
  for (const choice of ["best", "1080p", "720p", "480p"] as const) {
    const best = choice === "best";
    const cap = best ? Infinity : Number(choice.slice(0, -1));
    // A cap ranks before quality, so only Best counts it.
    const rank = (format: (typeof formats)[number]) =>
      best ? format.rank : format.rank.slice(0, 2);
    const under = formats.filter((format) => format.size <= cap);
    const eligible = under.length ? under : formats;
    const top = rank(eligible.toSorted((a, b) => after(rank(a), rank(b)))[0]!);
    let ranked = eligible.filter((format) => !after(rank(format), top));
    if (best) {
      const res = Math.max(...ranked.map((format) => format.res));
      ranked = ranked.filter((format) => format.res === res);
    }
    const sizes = ranked.map((format) => format.size);
    const size = under.length ? Math.max(...sizes) : Math.min(...sizes);
    const fps = Math.max(...ranked.filter((format) => format.size === size).map((f) => f.fps));
    labels[choice] = sizeLabel(size, fps);
  }
  const selected = (Array.isArray(info.requested_formats) ? info.requested_formats : [info]).find(
    (stream): stream is Metadata => object(stream) && stream.vcodec !== "none",
  );
  const size = selected && formatSize(selected);
  if (selected && size) labels[current] = sizeLabel(size, Number(selected.fps) || 0);
  else delete labels[current];
  return labels;
}

type Options = YtDlpOptions &
  VideoDeliveryOptions & { fetch: typeof fetch; vp9: boolean; pageSignal?: AbortSignal };

async function pageStream(
  source: string,
  options: Pick<Options, "fetch" | "signal">,
): Promise<WebMediaSource | { youtube: string } | undefined> {
  const signal = AbortSignal.any([
    ...(options.signal ? [options.signal] : []),
    AbortSignal.timeout(6000),
  ]);
  try {
    const response = await options.fetch(source, {
      signal,
      credentials: "omit",
      redirect: "error",
    });
    const type = response.headers.get("content-type") ?? "";
    if (!response.ok || !type.includes("text/html")) {
      await response.body?.cancel();
      if (response.ok && /^(?:audio|video)\//i.test(type)) {
        return {
          source,
          publicNetwork: true,
          audioOnly: /^audio\//i.test(type),
          hls: /mpegurl/i.test(type),
        };
      }
      return;
    }
    const html = await readProviderText(
      response,
      2 * 1024 * 1024,
      signal,
      new Error("Page too large."),
    );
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
  } catch {
    options.signal?.throwIfAborted();
    return;
  }
}

export async function resolveOtherSite(source: string, options: Options): Promise<WebMediaSource> {
  const pageSignal = options.pageSignal ?? options.signal;
  const stream = await pageStream(source, { fetch: options.fetch, signal: pageSignal });
  if (stream && "youtube" in stream)
    return resolveYouTube(stream.youtube, {
      ...options,
      signal: pageSignal ?? AbortSignal.timeout(30_000),
    });
  if (stream?.hls) {
    const manifestSignal = AbortSignal.any([
      ...(pageSignal ? [pageSignal] : []),
      AbortSignal.timeout(6000),
    ]);
    const guarded = ((input: RequestInfo | URL, init?: RequestInit) =>
      options.fetch(input, { ...init, credentials: "omit", redirect: "error" })) as typeof fetch;
    const manifest = await fetchHlsMaster(
      stream.source,
      stream.headers ?? {},
      guarded,
      manifestSignal,
      false,
    ).catch((error) => {
      pageSignal?.throwIfAborted();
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
  const { signal, subtitleLanguage = "", playbackId, output } = options;
  const selectedQuality = normalizeQuality(options.quality);
  const cap = selectedQuality === "best" ? "" : selectedQuality.slice(0, -1);
  const branch = (filter: string) =>
    output?.picture && !output.sound
      ? `bv${filter}${playable}/b${filter}${playable}`
      : `bv*${filter}${playable}+ba${playable}/b${filter}${playable}`;
  const format =
    output?.picture === false && output.sound
      ? `ba${playable}/b${playable}`
      : cap
        ? `${branch(`[height<=?${cap}]`)}/${branch("")}`
        : branch("");
  return resolveWithYtDlp(
    [
      "--no-playlist",
      "--playlist-items",
      "1",
      "--dump-single-json",
      "--format",
      format,
      ...(cap ? ["--format-sort", `lang,height:${cap}`] : []),
      "--write-subs",
      "--sub-langs",
      "all,-live_chat",
      "--sub-format",
      "vtt/srt",
      "--",
      source,
    ],
    options,
    "other",
    async (extracted) => {
      const info = parseInfo(extracted);
      if (info._has_drm === true) await rejectDrm(info, signal);
      const media = parseMedia(info, subtitleLanguage);
      // Audio selected for an output does not make a video item intrinsically
      // audio-only. Picture can be restored with another preparation of this item.
      if (output?.picture === false && output.sound && media.audioOnly)
        media.audioOnly =
          (Array.isArray(info.formats) &&
            info.formats.length > 0 &&
            info.formats.every((format) => object(format) && format.vcodec === "none")) ||
          undefined;
      media.publicNetwork = true;
      const labels = media.audioOnly ? undefined : videoQualities(info, selectedQuality);
      // A capped HLS master adapts below its cap, so each choice names its ceiling.
      if (labels)
        media.videoQualities = media.hlsMaxHeight
          ? Object.fromEntries(
              Object.entries(labels).map(([choice, label]) => [choice, `Up to ${label}`]),
            )
          : labels;
      try {
        media.headers = sanitizeHeaders(object(info.http_headers) ? info.http_headers : undefined);
      } catch {
        /* Invalid headers only cost a relay its extra headers. */
      }
      logMediaResolution(playbackId, info, media.headers);
      // A live variant can be bound to the extractor session. If the Device's
      // request would be refused, let it start a fresh session at the master.
      if (
        media.metadata?.endless &&
        !media.audioSource &&
        typeof info.manifest_url === "string" &&
        media.source !== URL.parse(info.manifest_url)?.href &&
        String(info.protocol).startsWith("m3u8")
      ) {
        const response = await publicFetch(media.source, {
          signal: AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(5000)]),
        }).catch(() => null);
        await response?.body?.cancel();
        if (response?.status === 403) media.source = mediaUrl(info.manifest_url);
      }

      return media;
    },
  );
}
export async function inspectOtherSite(
  source: string,
  signal?: AbortSignal,
  request: typeof fetch = publicFetch,
) {
  const page = await pageStream(source, { fetch: request, signal });
  if (page && "youtube" in page) return inspectYouTube(page.youtube, signal);
  if (page) return page.metadata ?? {};
  return publicMetadata(
    parseInfo(
      await runYtDlp(
        [
          "--no-playlist",
          "--playlist-items",
          "1",
          "--dump-single-json",
          "--ignore-no-formats-error",
          "--",
          source,
        ],
        { signal },
      ),
    ),
  );
}
