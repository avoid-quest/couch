import { parseHlsManifest, type MediaDelivery, type StreamFormat } from "@avoid.quest/sources";
import { getMedia } from "@avoid.quest/sources/youtube-direct";
import { browseYouTube, youtubeClient, youtubeThumbnail } from "./providers/youtube";
import { fetchHlsMaster, runKitEffect } from "./kit-video-transport";
import {
  buildKitWebMedia,
  buildQualityLabels,
  mediaUrl,
  normalizeQuality,
  pickForChoice,
  sanitizeMetadata,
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
  const metadata = {
    title: item?.title,
    thumbnail: youtubeThumbnail(item),
    duration: item?.durationSec,
    endless: delivery.live ?? false,
    creator: item?.creator?.url ? { title: item.creator.name, url: item.creator.url } : undefined,
  };
  const base = { ...options, extractor: "youtube", metadata };
  const choice = normalizeQuality(options.quality);
  const hls = delivery.video?.find((row) => row.protocol === "hls");
  const soundOnly = options.output?.picture === false && options.output.sound;
  const pictureOnly = options.output?.picture && !options.output.sound;
  const audio = delivery.audio?.find(
    (row) => row.protocol === "progressive" && (options.vp9 || /^(mp4a|aac)/.test(row.codec ?? "")),
  );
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
      width: v.resolution!.width,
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
  if (hls && (delivery.live || ((!soundOnly || !audio) && (!options.vp9 || !sizes.length))))
    return fromHls(hls);
  // A signed URL may already be refused. Probe the selected pair together,
  // then try the independent HLS master or one alternate file.
  let remaining = sizes;
  let sound = audio;
  let checkedSound = false;
  for (let attempt = 0; attempt < 2; attempt++) {
    const chosen = remaining.length ? pickForChoice(remaining, choice) : undefined;
    const available = remaining.filter((s) => s.height === chosen?.height && s.fps === chosen?.fps);
    const video = available.map((row) => row.format);
    const primary =
      soundOnly && sound
        ? sound
        : (video.find((row) => /^vp0?9/.test(row.codec ?? "")) ?? video[0]);
    if (!primary) break;
    const source = mediaUrl(primary.url);
    const audioSource =
      primary.videoOnly && !pictureOnly && sound ? mediaUrl(sound.url) : undefined;
    const [valid, soundOk]: [boolean, boolean] = await Promise.all([
      probe(source, options),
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
    if (hls) return fromHls(hls);
    checkedSound = soundOk;
    if (!soundOk || primary === sound) sound = undefined;
    remaining = remaining.filter(
      (row) => row.url !== source && (sound || pictureOnly || !row.format.videoOnly),
    );
  }
  throw new ExtractionError("YouTube offers no compatible media format.");
}

export async function resolveYouTube(url: string, options: Options) {
  const client = await youtubeClient(options.signal, options.fetch);
  const { value } = await runKitEffect(
    getMedia(client, url),
    options.signal,
    25000,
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
