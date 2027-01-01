import {
  parseHlsManifest,
  SourceRequestConfig,
  type MediaDelivery,
  type StreamFormat,
} from "@avoid.quest/sources";
import { YouTubeDirect } from "@avoid.quest/sources/youtube-direct";
import { browseYouTube, youtubeThumbnail } from "./providers/youtube";
import { Effect } from "effect";
import { catalogueTransport } from "./providers/http";
import { fetchHlsMaster, playbackFailure, RESOLVE_TIMEOUT_MS } from "./kit-video-transport";
import { runtime } from "./runtime";
import {
  buildKitWebMedia,
  buildQualityLabels,
  mediaUrl,
  normalizeQuality,
  pickForChoice,
  sanitizeMetadata,
  sourceMetadata,
  type VideoDeliveryOptions,
} from "./kit-video-media";
import { ExtractionError } from "./media-errors";
import type { WebMediaSource } from "./web-media";

type Options = VideoDeliveryOptions & { signal: AbortSignal; vp9: boolean; playlist?: boolean };

function candidates(formats: readonly StreamFormat[]) {
  return formats.flatMap((f) =>
    f.height && f.width
      ? [
          {
            format: f,
            url: mediaUrl(f.url),
            height: Math.min(f.height, f.width),
            width: Math.max(f.height, f.width),
            fps: f.fps ?? 0,
            bandwidth: f.bitrate ?? 0,
          },
        ]
      : [],
  );
}

async function probe(url: string, options: Options) {
  let response: Response;
  try {
    response = await catalogueTransport.fetch(url, {
      // As a player asks: YouTube can send the first byte of a file and refuse the rest.
      headers: { Range: "bytes=0-" },
      signal: options.signal,
    });
  } catch {
    options.signal.throwIfAborted();
    throw new ExtractionError("YouTube did not respond. Try again shortly.");
  }
  await response.body?.cancel().catch(() => {});
  if ([403, 404, 410].includes(response.status)) return false;
  if (!response.ok) throw new ExtractionError("YouTube refused to send this. Try again shortly.");
  return true;
}

export async function selectYouTubeMedia(
  delivery: MediaDelivery,
  options: Options,
): Promise<WebMediaSource> {
  const { item } = delivery;
  const metadata = sourceMetadata(item, {
    thumbnail: youtubeThumbnail(item),
    endless: delivery.live ?? false,
  });
  const base = { ...options, extractor: "youtube", metadata };
  const choice = normalizeQuality(options.quality);
  const hls = delivery.video?.find((row) => row.protocol === "hls");
  const soundOnly = options.output?.picture === false && options.output.sound;
  const pictureOnly = options.output?.picture && !options.output.sound;
  const audios = (delivery.audio ?? []).filter(
    (row) => row.protocol === "progressive" && (options.vp9 || /^(mp4a|aac)/.test(row.codec ?? "")),
  );
  const audio = audios[0];
  const formats = (delivery.video ?? []).filter(
    (row) =>
      row.protocol === "progressive" &&
      (/^(avc1|h264)/.test(row.codec ?? "") || (options.vp9 && /^vp0?9/.test(row.codec ?? ""))) &&
      (!row.videoOnly || audio || pictureOnly),
  );
  // Keep the original audio paired with its variant instead of letting the master pick a dub.
  async function fromHls(hls: StreamFormat) {
    const url = mediaUrl(hls.url);
    const manifest = await fetchHlsMaster(
      url,
      {},
      catalogueTransport.fetch,
      options.signal,
      !!delivery.live,
    );
    const parsed = parseHlsManifest(manifest.text, manifest.url);
    const media = buildKitWebMedia({
      ...base,
      url,
      delivery: { ...delivery, primary: hls },
      manifest,
      allowExternalSubtitlesOnMaster: true,
    });
    if (parsed?.kind !== "master" || delivery.live) return media;
    const trackOf = (group: string | undefined) => {
      const tracks = parsed.renditions.filter(
        (r) => r.type === "AUDIO" && r.groupId === group && r.url,
      );
      return (
        tracks.find((r) => /original/i.test(r.name)) ?? tracks.find((r) => r.isDefault) ?? tracks[0]
      );
    };
    if (soundOnly) {
      // YouTube has a low and a high group; the best picture goes with the high one.
      const best = parsed.variants.toSorted((a, b) => b.bandwidth - a.bandwidth)[0];
      const track = trackOf(best?.audioGroup);
      return track?.url
        ? { ...media, source: mediaUrl(track.url), hlsMaxHeight: undefined }
        : media;
    }
    const variants = parsed.variants.filter(
      (v) =>
        v.resolution &&
        (!v.codecs || /avc1|h264/.test(v.codecs) || (options.vp9 && /vp0?9/.test(v.codecs))),
    );
    const isVp9 = (url: string) => /vp0?9/.test(variants.find((v) => v.url === url)?.codecs ?? "");
    const all = variants.map((v) => ({
      url: v.url,
      height: Math.min(v.resolution!.height, v.resolution!.width),
      width: Math.max(v.resolution!.height, v.resolution!.width),
      fps: v.frameRate ?? 0,
      bandwidth: v.bandwidth,
    }));
    // VP9 comes before H.264 of its size, as among files: Chromium fails on some of YouTube's H.264 after a seek.
    const sizes = all.filter(
      (size) =>
        isVp9(size.url) ||
        !all.some(
          (other) => isVp9(other.url) && other.height === size.height && other.fps === size.fps,
        ),
    );
    if (!sizes.length)
      throw new ExtractionError("YouTube doesn't offer this in a way Couch can play.");
    const chosen = pickForChoice(sizes, choice);
    const group = variants.find((v) => v.url === chosen.url)?.audioGroup;
    const track = trackOf(group);
    if (group && !track?.url)
      throw new ExtractionError("YouTube doesn't offer this in a way Couch can play.");
    const video = mediaUrl(chosen.url);
    const paired =
      track?.url && !pictureOnly
        ? { video, audio: mediaUrl(track.url), bandwidth: Math.max(1, chosen.bandwidth) }
        : undefined;
    return {
      ...media,
      source: paired ? url : video,
      hlsSelection: paired,
      hlsMaxHeight: undefined,
      videoQualities: buildQualityLabels(sizes, false),
    };
  }

  const sizes = candidates(formats);
  let triedHls = false;
  let hlsError: unknown;
  const tryHlsFallback = async (): Promise<WebMediaSource | undefined> => {
    if (!hls || triedHls) return undefined;
    triedHls = true;
    try {
      return await fromHls(hls);
    } catch (error) {
      options.signal.throwIfAborted();
      if (!(error instanceof ExtractionError)) throw error;
      hlsError = error;
      return undefined;
    }
  };
  const pickPrimary = (
    pool: typeof sizes,
    sound: StreamFormat | undefined,
  ): StreamFormat | undefined => {
    if (soundOnly && sound) return sound;
    const chosen = pool.length ? pickForChoice(pool, choice) : undefined;
    if (!chosen) return undefined;
    const matches = pool
      .filter((row) => row.height === chosen.height && row.fps === chosen.fps)
      .map((row) => row.format);
    return matches.find((row) => /^vp0?9/.test(row.codec ?? "")) ?? matches[0];
  };

  // YouTube sends HLS as fast as the line goes. A file comes hardly faster than it plays, and is refused at times.
  if (hls && (delivery.live || !soundOnly || !audio || options.playlist)) {
    if (delivery.live || !sizes.length) return fromHls(hls);
    const hlsMedia = await tryHlsFallback();
    if (hlsMedia) return hlsMedia;
  }

  // A signed URL may already be refused. Probe the selected pair together,
  // then try one alternate compatible audio, the independent HLS master,
  // or one alternate video / muxed stream.
  let remaining = sizes;
  let audioIndex = 0;
  let sound = audios[audioIndex];
  let checkedSound = false;
  let checkedVideo: string | undefined;
  let videoRetries = 0;
  const maxAudioCandidates = Math.min(audios.length, 2);
  const nextAudio = () => (audioIndex + 1 < maxAudioCandidates ? audios[++audioIndex] : undefined);

  while (remaining.length > 0 || (soundOnly && sound)) {
    const primary = pickPrimary(remaining, sound);
    if (!primary) break;
    const source = mediaUrl(primary.url);
    const primaryWasSound = primary === sound;
    const audioSource =
      primary.videoOnly && !pictureOnly && sound ? mediaUrl(sound.url) : undefined;
    const [valid, soundOk] = await Promise.all([
      checkedVideo === source || probe(source, options),
      !audioSource || checkedSound || probe(audioSource, options),
    ]);
    if (valid && soundOk) {
      const media = buildKitWebMedia({
        ...base,
        url: source,
        delivery: { ...delivery, primary, audio: undefined, video: undefined },
      });
      return { ...media, audioSource, videoQualities: buildQualityLabels(remaining, false) };
    }
    const audioFailed = !soundOk || (primaryWasSound && !valid);
    if (valid && !primaryWasSound) checkedVideo = source;
    if (audioSource && soundOk) checkedSound = true;
    if (audioFailed && (valid || primaryWasSound) && audioIndex + 1 < maxAudioCandidates) {
      sound = nextAudio();
      checkedSound = false;
      continue;
    }
    const hlsMedia = await tryHlsFallback();
    if (hlsMedia) return hlsMedia;
    if (audioFailed) {
      sound = nextAudio();
      checkedSound = false;
    }
    if (!valid && !primaryWasSound && ++videoRetries > 1) break;
    remaining = remaining.filter(
      (row) => (valid || row.url !== source) && (sound || pictureOnly || !row.format.videoOnly),
    );
  }
  if (hlsError) throw hlsError;
  throw new ExtractionError("YouTube doesn't offer this in a way Couch can play.");
}

export async function resolveYouTube(url: string, options: Options) {
  const delivery = await runtime
    .runPromise(
      YouTubeDirect.getMedia(url).pipe(
        // YouTube's requests share playback's deadline, not Core's 12 s per request.
        Effect.updateService(SourceRequestConfig, (config) => ({
          ...config,
          timeoutMs: RESOLVE_TIMEOUT_MS,
        })),
        Effect.timeout(RESOLVE_TIMEOUT_MS),
      ),
      { signal: options.signal },
    )
    .catch(playbackFailure(options.signal));
  return selectYouTubeMedia(delivery, options);
}

export async function inspectYouTube(source: string, signal?: AbortSignal) {
  const { items } = await browseYouTube({ url: source }, signal);
  const item = items[0];
  if (!item) throw new ExtractionError("YouTube didn't send this video. Try again.");
  return sanitizeMetadata({
    title: item.title,
    duration: item.duration,
    thumbnail: item.thumbnail,
    creator: item.creator,
    endless: item.live,
  });
}
