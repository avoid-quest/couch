import {
  parseHlsManifest,
  SourceRequestConfig,
  type HlsMasterPlaylist,
  type HlsVariantStream,
  type MediaDelivery,
  type StreamFormat,
} from "@avoid.quest/sources";
import { YouTubeDirect } from "@avoid.quest/sources/youtube-direct";
import { Effect } from "effect";
import { constVoid } from "effect/Function";

import {
  buildKitWebMedia,
  sanitizeMetadata,
  sourceMetadata,
  type VideoDeliveryOptions,
} from "./kit-video-media";
import {
  fetchHlsMaster,
  playbackFailure,
  RESOLVE_TIMEOUT_MS,
} from "./kit-video-transport";
import { ExtractionError } from "./media-errors";
import {
  buildQualityLabels,
  mediaUrl,
  normalizeQuality,
  pickForChoice,
} from "./media-selection";
import { catalogueTransport } from "./providers/http";
import { browseYouTube, youtubeThumbnail } from "./providers/youtube";
import { runtime } from "./runtime";
import type { WebMediaSource } from "./web-media";

type Options = VideoDeliveryOptions & {
  signal: AbortSignal;
  vp9: boolean;
  playlist?: boolean;
};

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
      : []
  );
}

async function probe(url: string, options: Options) {
  let response: Response;
  try {
    response = await catalogueTransport.fetch(url, {
      headers: { Range: "bytes=0-" },
      signal: options.signal,
    });
  } catch {
    options.signal.throwIfAborted();
    throw new ExtractionError("YouTube did not respond. Try again shortly.");
  }
  await response.body?.cancel().catch(constVoid);
  if ([403, 404, 410].includes(response.status)) return false;
  if (!response.ok)
    throw new ExtractionError(
      "YouTube refused to send this. Try again shortly."
    );
  return true;
}

const unplayable = () =>
  new ExtractionError("YouTube doesn't offer this in a way Couch can play.");

type Wanted = ReturnType<typeof wantedFrom>;
function wantedFrom(delivery: MediaDelivery, options: Options) {
  const { video = [], audio = [] } = delivery;
  const { output, vp9 } = options;
  const isPictureOnly = !!output?.picture && !output.sound;
  const audios = audio.filter(
    (row) =>
      row.protocol === "progressive" &&
      (vp9 || /^(?:mp4a|aac)/u.test(row.codec ?? ""))
  );
  const formats = video.filter(
    (row) =>
      row.protocol === "progressive" &&
      (/^(?:avc1|h264)/u.test(row.codec ?? "") ||
        (vp9 && /^vp0?9/u.test(row.codec ?? ""))) &&
      (!row.videoOnly || audios.length || isPictureOnly)
  );
  return {
    choice: normalizeQuality(options.quality),
    isSoundOnly: output?.picture === false && output.sound,
    isPictureOnly,
    audios,
    sizes: candidates(formats),
    playlist: video.find((row) => row.protocol === "hls"),
  };
}

function audioTrack(
  { renditions }: HlsMasterPlaylist,
  group: string | undefined
) {
  const tracks = renditions.filter(
    (row) => row.type === "AUDIO" && row.groupId === group && row.url
  );
  return (
    tracks.find((row) => /original/iu.test(row.name)) ??
    tracks.find((row) => row.isDefault) ??
    tracks[0]
  );
}

const isVp9 = (codecs = "") => /vp0?9/u.test(codecs);

const playableVariants = ({ variants }: HlsMasterPlaylist, vp9: boolean) =>
  variants.filter(
    ({ resolution, codecs }) =>
      resolution &&
      (!codecs || /avc1|h264/u.test(codecs) || (vp9 && isVp9(codecs)))
  );

function playlistSizes(variants: readonly HlsVariantStream[]) {
  const isVp9At = (address: string) =>
    isVp9(variants.find(({ url }) => url === address)?.codecs);
  const all = variants.flatMap(({ url, resolution, frameRate, bandwidth }) =>
    resolution
      ? [
          {
            url,
            height: Math.min(resolution.height, resolution.width),
            width: Math.max(resolution.height, resolution.width),
            fps: frameRate ?? 0,
            bandwidth,
          },
        ]
      : []
  );
  return all.filter(
    (size) =>
      isVp9At(size.url) ||
      !all.some(
        (other) =>
          isVp9At(other.url) &&
          other.height === size.height &&
          other.fps === size.fps
      )
  );
}

function fromMaster(
  media: WebMediaSource,
  address: string,
  master: HlsMasterPlaylist,
  { choice, isSoundOnly, isPictureOnly }: Wanted,
  vp9: boolean
): WebMediaSource {
  if (isSoundOnly) {
    const [best] = master.variants.toSorted(
      (a, b) => b.bandwidth - a.bandwidth
    );
    const track = audioTrack(master, best?.audioGroup);
    return track?.url
      ? { ...media, source: mediaUrl(track.url), hlsMaxHeight: undefined }
      : media;
  }
  const variants = playableVariants(master, vp9);
  const sizes = playlistSizes(variants);
  const chosen = pickForChoice(sizes, choice);
  const group = variants.find(({ url }) => url === chosen?.url)?.audioGroup;
  const track = audioTrack(master, group);
  if (!chosen || (group && !track?.url)) throw unplayable();
  const video = mediaUrl(chosen.url);
  const paired =
    track?.url && !isPictureOnly
      ? {
          video,
          audio: mediaUrl(track.url),
          bandwidth: Math.max(1, chosen.bandwidth),
        }
      : undefined;
  return {
    ...media,
    source: paired ? address : video,
    hlsSelection: paired,
    hlsMaxHeight: undefined,
    videoQualities: buildQualityLabels(sizes, false),
  };
}

async function fromPlaylist(
  delivery: MediaDelivery,
  playlist: StreamFormat,
  wanted: Wanted,
  options: Options
) {
  const url = mediaUrl(playlist.url);
  const manifest = await fetchHlsMaster(
    url,
    {},
    catalogueTransport.fetch,
    options.signal,
    !!delivery.live
  );
  const parsed = parseHlsManifest(manifest.text, manifest.url);
  const media = buildKitWebMedia({
    ...optionsFor(delivery, options),
    url,
    delivery: { ...delivery, primary: playlist },
    manifest,
    allowExternalSubtitlesOnMaster: true,
  });
  return parsed.kind === "master" && !delivery.live
    ? fromMaster(media, url, parsed, wanted, options.vp9)
    : media;
}

const optionsFor = (delivery: MediaDelivery, options: Options) => ({
  ...options,
  extractor: "youtube",
  metadata: sourceMetadata(delivery.item, {
    thumbnail: youtubeThumbnail(delivery.item),
    endless: delivery.live ?? false,
  }),
});

function pickFormat(
  sizes: Wanted["sizes"],
  sound: StreamFormat | undefined,
  { isSoundOnly, choice }: Wanted
): StreamFormat | undefined {
  if (isSoundOnly && sound) return sound;
  const chosen = pickForChoice(sizes, choice);
  const matches = sizes
    .filter((row) => row.height === chosen?.height && row.fps === chosen.fps)
    .map((row) => row.format);
  return matches.find((row) => /^vp0?9/u.test(row.codec ?? "")) ?? matches[0];
}

// oxlint-disable-next-line complexity -- one retry: what is tried next depends on what the last try showed
async function fromFiles(
  delivery: MediaDelivery,
  wanted: Wanted,
  options: Options,
  tryPlaylist: () => Promise<WebMediaSource | undefined>
): Promise<WebMediaSource | undefined> {
  const { sizes, audios, isSoundOnly, isPictureOnly } = wanted;
  let remaining = sizes;
  let audioIndex = 0;
  let sound = audios[audioIndex];
  let checkedSound = false;
  let checkedVideo: string | undefined;
  let videoRetries = 0;
  const maxAudioCandidates = Math.min(audios.length, 2);
  const nextAudio = () =>
    audioIndex + 1 < maxAudioCandidates ? audios[++audioIndex] : undefined;

  while (remaining.length > 0 || (isSoundOnly && sound)) {
    const primary = pickFormat(remaining, sound, wanted);
    if (!primary) break;
    const source = mediaUrl(primary.url);
    const primaryWasSound = primary === sound;
    const audioSource =
      primary.videoOnly && !isPictureOnly && sound
        ? mediaUrl(sound.url)
        : undefined;
    // oxlint-disable-next-line no-await-in-loop -- tries the next choice only when this one fails
    const [valid, soundOk] = await Promise.all([
      checkedVideo === source || probe(source, options),
      !audioSource || checkedSound || probe(audioSource, options),
    ]);
    if (valid && soundOk) {
      const media = buildKitWebMedia({
        ...optionsFor(delivery, options),
        url: source,
        delivery: { ...delivery, primary, audio: undefined, video: undefined },
      });
      return {
        ...media,
        audioSource,
        videoQualities: buildQualityLabels(remaining, false),
      };
    }
    const audioFailed = !soundOk || (primaryWasSound && !valid);
    if (valid && !primaryWasSound) checkedVideo = source;
    if (audioSource && soundOk) checkedSound = true;
    if (
      audioFailed &&
      (valid || primaryWasSound) &&
      audioIndex + 1 < maxAudioCandidates
    ) {
      sound = nextAudio();
      checkedSound = false;
      continue;
    }
    // oxlint-disable-next-line no-await-in-loop -- tries the next choice only when this one fails
    const listed = await tryPlaylist();
    if (listed) return listed;
    if (audioFailed) {
      sound = nextAudio();
      checkedSound = false;
    }
    if (!valid && !primaryWasSound && ++videoRetries > 1) break;
    const hasSound = !!sound || isPictureOnly;
    remaining = remaining.filter(
      (row) =>
        (valid || row.url !== source) && (hasSound || !row.format.videoOnly)
    );
  }
}

export async function selectYouTubeMedia(
  delivery: MediaDelivery,
  options: Options
): Promise<WebMediaSource> {
  const wanted = wantedFrom(delivery, options);
  const { playlist, sizes, audios, isSoundOnly } = wanted;
  let hasTried = false;
  let refused: ExtractionError | undefined;
  const tryPlaylist = async (): Promise<WebMediaSource | undefined> => {
    if (!playlist || hasTried) return undefined;
    hasTried = true;
    try {
      return await fromPlaylist(delivery, playlist, wanted, options);
    } catch (error) {
      options.signal.throwIfAborted();
      if (!(error instanceof ExtractionError)) throw error;
      refused = error;
      return undefined;
    }
  };
  if (
    playlist &&
    (delivery.live || !isSoundOnly || !audios.length || options.playlist)
  ) {
    if (delivery.live || !sizes.length)
      return fromPlaylist(delivery, playlist, wanted, options);
    const media = await tryPlaylist();
    if (media) return media;
  }
  const media = await fromFiles(delivery, wanted, options, tryPlaylist);
  if (media) return media;
  throw refused ?? unplayable();
}

export async function resolveYouTube(url: string, options: Options) {
  const delivery = await runtime
    .runPromise(
      YouTubeDirect.getMedia(url).pipe(
        Effect.updateService(SourceRequestConfig, (config) => ({
          ...config,
          timeoutMs: RESOLVE_TIMEOUT_MS,
        })),
        Effect.timeout(RESOLVE_TIMEOUT_MS)
      ),
      { signal: options.signal }
    )
    .catch(playbackFailure(options.signal));
  return selectYouTubeMedia(delivery, options);
}

export async function inspectYouTube(source: string, signal?: AbortSignal) {
  const { items } = await browseYouTube({ url: source }, signal);
  const item = items[0];
  if (!item)
    throw new ExtractionError("YouTube didn't send this video. Try again.");
  return sanitizeMetadata({
    title: item.title,
    duration: item.duration,
    thumbnail: item.thumbnail,
    creator: item.creator,
    endless: item.live,
  });
}
