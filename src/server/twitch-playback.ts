import type { SourceItem } from "@avoid.quest/sources";
import { Twitch } from "@avoid.quest/sources/twitch";
import { Effect, Option } from "effect";
import { FetchHttpClient } from "effect/http";

import {
  buildKitWebMedia,
  sanitizeMetadata,
  sourceMetadata,
} from "./kit-video-media";
import {
  createGuardedFetch,
  isCleanHttps,
  fetchHlsMaster,
  playbackFailure,
  INSPECT_TIMEOUT_MS,
  RESOLVE_TIMEOUT_MS,
  type KitVideoOptions,
  type KitInspectOptions,
} from "./kit-video-transport";
import { ExtractionError, UnavailableError } from "./media-errors";
import { mediaUrl } from "./media-selection";
import { runtime } from "./runtime";
import type { WebMediaMetadata, WebMediaSource } from "./web-media";

const TWITCH_MEDIA_HOST_RE =
  /^(?:[a-z\d-]+\.)*(?:twitch\.tv|ttvnw\.net|jtvnw\.net|twitchcdn\.net)$/iu;
type TwitchTarget =
  | { kind: "channel"; login: string; canonicalUrl: string }
  | { kind: "video"; id: string; canonicalUrl: string }
  | { kind: "clip"; canonicalUrl: string };

function parseTwitchTarget(source: string): TwitchTarget {
  const parsed = new URL(source);
  if (parsed.port)
    throw new ExtractionError("Open a specific Twitch channel, video or clip.");
  const ref = Twitch.parseUrl(source);
  if (ref?.kind === "video" && ref.id)
    return { kind: ref.kind, id: ref.id, canonicalUrl: ref.canonicalUrl };
  if (ref?.kind === "clip")
    return { kind: ref.kind, canonicalUrl: ref.canonicalUrl };
  if (
    ref?.kind === "channel" &&
    ref.id &&
    parsed.pathname.split("/").filter(Boolean).length === 1
  )
    return { kind: "channel", login: ref.id, canonicalUrl: ref.canonicalUrl };
  throw new ExtractionError("Open a specific Twitch channel, video or clip.");
}

const isTwitchStreamUrl = (url: URL) =>
  isCleanHttps(url) && TWITCH_MEDIA_HOST_RE.test(url.hostname);

function createTwitchFetch(target: TwitchTarget): typeof fetch {
  return createGuardedFetch({
    maxRedirects: 3,
    allow: (url, method, hop) => {
      if (!isCleanHttps(url)) return false;
      if (url.origin === "https://gql.twitch.tv")
        return (
          hop === 0 &&
          method === "POST" &&
          url.pathname === "/gql" &&
          !url.search &&
          !url.hash
        );
      if (method !== "GET") return false;
      if (url.origin === "https://usher.ttvnw.net")
        return /^\/(?:api\/channel\/hls\/|vod\/)/u.test(url.pathname);
      if (
        target.kind === "video" &&
        hop === 0 &&
        /^d[a-z0-9]+\.cloudfront\.net$/u.test(url.hostname)
      )
        return (
          url.pathname.endsWith(`/storyboards/${target.id}-info.json`) &&
          !url.search &&
          !url.hash
        );
      return TWITCH_MEDIA_HOST_RE.test(url.hostname);
    },
    sanitizeHeaders: (url, headers) => {
      if (url.origin !== "https://gql.twitch.tv") headers.delete("client-id");
    },
  });
}

const twitchItemMetadata = (
  item: SourceItem | undefined,
  fallbackTitle?: string
) =>
  sourceMetadata(item, { title: item?.title ?? fallbackTitle, endless: false });

export async function resolveTwitch(
  source: string,
  options: KitVideoOptions
): Promise<WebMediaSource> {
  const target = parseTwitchTarget(source);
  const guarded = createTwitchFetch(target);
  const effect = Effect.gen(function* () {
    if (target.kind === "channel") {
      const [status, delivery] = yield* Effect.all(
        [
          Twitch.getLiveStatus(target.login).pipe(Effect.option),
          Twitch.getMedia(target.canonicalUrl),
        ],
        { concurrency: 2 }
      );
      const liveStatus = Option.getOrUndefined(status) ?? undefined;
      return {
        delivery,
        metadata: sanitizeMetadata({
          title: liveStatus?.title || delivery.title || liveStatus?.channelName,
          thumbnail: liveStatus?.images?.[0]?.url,
          creator: liveStatus?.channelUrl
            ? {
                title: liveStatus.channelName ?? target.login,
                url: liveStatus.channelUrl,
              }
            : undefined,
          endless: true,
        }),
      };
    }
    const [item, delivery] = yield* Effect.all(
      [
        Twitch.get(target.canonicalUrl).pipe(Effect.option),
        Twitch.getMedia(target.canonicalUrl),
      ],
      { concurrency: 2 }
    );
    return {
      delivery,
      metadata: twitchItemMetadata(Option.getOrUndefined(item), delivery.title),
    };
  });
  const deadline = AbortSignal.timeout(RESOLVE_TIMEOUT_MS);
  const cancellation = AbortSignal.any([
    ...(options.signal ? [options.signal] : []),
    deadline,
  ]);
  const { delivery, metadata } = await runtime
    .runPromise(
      effect.pipe(Effect.provideService(FetchHttpClient.Fetch, guarded)),
      {
        signal: cancellation,
      }
    )
    .catch(playbackFailure(options.signal, deadline));
  const primary = delivery.primary;
  if (!primary)
    throw new UnavailableError("This video is unavailable or was removed.");
  let primaryUrl: URL;
  try {
    primaryUrl = new URL(mediaUrl(primary.url));
  } catch {
    throw new ExtractionError("Twitch doesn't offer this to play.");
  }
  if (!isTwitchStreamUrl(primaryUrl))
    throw new ExtractionError("Twitch doesn't offer this to play.");

  const live = target.kind === "channel" || delivery.live === true;
  let manifest: { url: string; text: string } | undefined;
  let filtered = delivery;
  if (primary.protocol === "hls") {
    manifest = await fetchHlsMaster(
      primaryUrl.href,
      primary.requiredHeaders ?? {},
      guarded,
      cancellation,
      live
    );
  } else {
    const safeVideos = (delivery.video ?? []).filter((format) => {
      try {
        return isTwitchStreamUrl(new URL(mediaUrl(format.url)));
      } catch {
        return false;
      }
    });
    if (!safeVideos.length)
      throw new ExtractionError("Twitch doesn't offer this to play.");
    filtered = { ...delivery, primary: safeVideos[0], video: safeVideos };
  }
  return buildKitWebMedia({
    extractor: "twitch",
    url: primaryUrl.href,
    delivery: filtered,
    manifest,
    metadata,
    quality: options.quality,
    subtitleLanguage: options.subtitleLanguage,
    playbackId: options.playbackId,
    output: options.output,
  });
}

export async function inspectTwitch(
  source: string,
  options: KitInspectOptions
): Promise<WebMediaMetadata> {
  const target = parseTwitchTarget(source);
  const read = Effect.gen(function* () {
    if (target.kind !== "channel")
      return twitchItemMetadata(yield* Twitch.get(target.canonicalUrl));
    const status = yield* Twitch.getLiveStatus(target.login);
    return (
      status &&
      sanitizeMetadata({
        title: status.title || status.channelName,
        thumbnail: status.images?.[0]?.url,
        creator: status.channelUrl
          ? {
              title: status.channelName ?? target.login,
              url: status.channelUrl,
            }
          : undefined,
        endless: status.isLive,
      })
    );
  }).pipe(
    Effect.timeout(INSPECT_TIMEOUT_MS),
    Effect.provideService(FetchHttpClient.Fetch, createTwitchFetch(target))
  );
  const metadata = await runtime
    .runPromise(read, { signal: options.signal })
    .catch(playbackFailure(options.signal));
  if (!metadata)
    throw new UnavailableError("This video is unavailable or was removed.");
  return metadata;
}
