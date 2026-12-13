import { parseHlsManifest, type MediaDelivery, type StreamFormat } from "@avoid.quest/sources";
import { getMedia } from "@avoid.quest/sources/youtube-direct";
import { browseYouTube, youtubeClient, youtubeThumbnail } from "./providers/youtube";
import { fetchHlsMaster, RESOLVE_TIMEOUT_MS, runKitEffect } from "./kit-video-transport";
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

type Options = VideoDeliveryOptions & { signal: AbortSignal; vp9: boolean; fetch: typeof fetch };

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
    response = await options.fetch(url, {
      headers: { Range: "bytes=0-0" },
      signal: options.signal,
    });
  } catch {
    options.signal.throwIfAborted();
    throw new ExtractionError("YouTube did not respond. Try again shortly.");
  }
  await response.body?.cancel().catch(() => {});
  if ([403, 404, 410].includes(response.status)) return false;
  if (!response.ok) throw new ExtractionError("YouTube refused this stream. Try again shortly.");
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
      (!row.videoOnly || (options.vp9 && (audio || pictureOnly))),
  );
  // WebKit needs HLS for separate picture and sound. Keep the original audio
  // paired with its variant instead of letting the master pick a dub.
  async function fromHls(hls: StreamFormat) {
    const url = mediaUrl(hls.url);
    const manifest = await fetchHlsMaster(url, {}, options.fetch, options.signal, !!delivery.live);
    const parsed = parseHlsManifest(manifest.text, manifest.url);
    const media = buildKitWebMedia({
      ...base,
      url,
      delivery: { ...delivery, primary: hls },
      manifest,
      allowExternalSubtitlesOnMaster: true,
    });
    if (parsed?.kind !== "master" || delivery.live || soundOnly) return media;
    const variants = parsed.variants.filter(
      (v) =>
        v.resolution &&
        (!v.codecs || /avc1|h264/.test(v.codecs) || (options.vp9 && /vp0?9/.test(v.codecs))),
    );
    const sizes = variants.map((v) => ({
      url: v.url,
      height: Math.min(v.resolution!.height, v.resolution!.width),
      width: Math.max(v.resolution!.height, v.resolution!.width),
      fps: v.frameRate ?? 0,
      bandwidth: v.bandwidth,
    }));
    if (!sizes.length) throw new ExtractionError("YouTube offers no compatible HLS format.");
    const chosen = pickForChoice(sizes, choice);
    const group = variants.find((v) => v.url === chosen.url)?.audioGroup;
    const tracks = parsed.renditions.filter(
      (r) => r.type === "AUDIO" && r.groupId === group && r.url,
    );
    const track =
      tracks.find((r) => /original/i.test(r.name)) ?? tracks.find((r) => r.isDefault) ?? tracks[0];
    if (group && !track?.url)
      throw new ExtractionError("YouTube offered no compatible audio track.");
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
  if (hls && (delivery.live || ((!soundOnly || !audio) && (!options.vp9 || !sizes.length)))) {
    if (delivery.live || !sizes.length) return fromHls(hls);
    triedHls = true;
    try {
      return await fromHls(hls);
    } catch (error) {
      options.signal.throwIfAborted();
      if (!(error instanceof ExtractionError)) throw error;
      hlsError = error;
    }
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
  for (;;) {
    const chosen = remaining.length ? pickForChoice(remaining, choice) : undefined;
    const available = remaining.filter((s) => s.height === chosen?.height && s.fps === chosen?.fps);
    const video = available.map((row) => row.format);
    const primary =
      soundOnly && sound
        ? sound
        : (video.find((row) => /^vp0?9/.test(row.codec ?? "")) ?? video[0]);
    if (!primary) break;
    const source = mediaUrl(primary.url);
    const primaryWasSound = primary === sound;
    const audioSource =
      primary.videoOnly && !pictureOnly && sound ? mediaUrl(sound.url) : undefined;
    const [valid, soundOk]: [boolean, boolean] = await Promise.all([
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
    const canTryNextAudio = audioFailed && audioIndex + 1 < maxAudioCandidates;
    if (valid && !primaryWasSound) checkedVideo = source;
    if (audioSource && soundOk) checkedSound = true;
    if (canTryNextAudio && (valid || primaryWasSound)) {
      sound = audios[++audioIndex];
      checkedSound = false;
      continue;
    }
    if (hls && !triedHls) {
      triedHls = true;
      try {
        return await fromHls(hls);
      } catch (error) {
        options.signal.throwIfAborted();
        if (!(error instanceof ExtractionError)) throw error;
        hlsError = error;
      }
    }
    if (audioFailed) {
      sound = audioIndex + 1 < maxAudioCandidates ? audios[++audioIndex] : undefined;
      checkedSound = false;
    }
    if (!valid && !primaryWasSound && ++videoRetries > 1) break;
    remaining = remaining.filter(
      (row) => (valid || row.url !== source) && (sound || pictureOnly || !row.format.videoOnly),
    );
    if (!valid && !primaryWasSound && !remaining.length) break;
  }
  if (hlsError) throw hlsError;
  throw new ExtractionError("YouTube offers no compatible media format.");
}

export async function resolveYouTube(url: string, options: Options) {
  const client = await youtubeClient(options.signal, options.fetch);
  const { value } = await runKitEffect(
    getMedia(client, url),
    options.signal,
    RESOLVE_TIMEOUT_MS,
    options.fetch,
    options.fetch,
  );
  return selectYouTubeMedia(value, options);
}

export async function inspectYouTube(source: string, signal?: AbortSignal) {
  const { items } = await browseYouTube({ url: source }, signal);
  const item = items[0];
  if (!item) throw new ExtractionError("YouTube did not return this video.");
  return sanitizeMetadata({
    title: item.title,
    duration: item.duration,
    thumbnail: item.thumbnail,
    creator: item.creator,
    endless: item.live,
  });
}
