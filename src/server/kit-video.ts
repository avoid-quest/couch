import { isAnimeSaturnHost } from "../shared/animesaturn";
import { isAnimeUnityHost } from "../shared/animeunity";
import { isMovies123Host } from "../shared/movies123";
import { providerForUrl } from "../shared/providers";
import { resolveVideoDelivery } from "./kit-video-media";
import type { KitVideoOptions, KitInspectOptions } from "./kit-video-transport";
import { mediaUrl, normalizeQuality } from "./media-selection";
import { inspectRaiPlay, resolveRaiPlay } from "./raiplay-playback";
import { streamingCommunityLink } from "./streamingcommunity";
import {
  inspectStreamingCommunity,
  resolveStreamingCommunity,
} from "./streamingcommunity-playback";
import { inspectTwitch, resolveTwitch } from "./twitch-playback";
import {
  resolveAnimeSaturnLink,
  resolveAnimeUnityLink,
  resolveMovies123Link,
} from "./video-delivery";
import type { WebMediaMetadata, WebMediaSource } from "./web-media";

export async function resolveKitVideo(
  url: string,
  options: KitVideoOptions = {}
): Promise<WebMediaSource | undefined> {
  options.signal?.throwIfAborted();
  const source = mediaUrl(url);
  normalizeQuality(options.quality);
  const host = new URL(source).hostname;

  const resolve = isMovies123Host(host)
    ? resolveMovies123Link
    : isAnimeSaturnHost(host)
      ? resolveAnimeSaturnLink
      : isAnimeUnityHost(host)
        ? resolveAnimeUnityLink
        : undefined;
  if (resolve) {
    const direct = await resolve(
      source,
      options.signal,
      options.subtitleLanguage
    );
    return resolveVideoDelivery(direct, options);
  }

  const scTarget = streamingCommunityLink(
    source,
    options.streamingCommunityOrigin
  );
  if (scTarget) return resolveStreamingCommunity(scTarget, options);

  const provider = providerForUrl(source);
  if (provider === "twitch") return resolveTwitch(source, options);
  if (provider === "raiplay") return resolveRaiPlay(source, options);
  return undefined;
}

export async function inspectKitVideo(
  url: string,
  options: KitInspectOptions = {}
): Promise<WebMediaMetadata | undefined> {
  options.signal?.throwIfAborted();
  const source = mediaUrl(url);

  const scTarget = streamingCommunityLink(
    source,
    options.streamingCommunityOrigin
  );
  if (scTarget) return inspectStreamingCommunity(scTarget, options);

  const provider = providerForUrl(source);
  if (provider === "twitch") return inspectTwitch(source, options);
  if (provider === "raiplay") return inspectRaiPlay(source, options);
  return undefined;
}
