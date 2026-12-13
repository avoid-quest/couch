import { isAnimeSaturnHost } from "../shared/animesaturn";
import { isAnimeUnityHost } from "../shared/animeunity";
import { isMovies123Host } from "../shared/movies123";
import { providerForUrl } from "../shared/providers";
import { resolveAnimeSaturnLink } from "./animesaturn";
import { resolveAnimeUnityLink } from "./animeunity";
import { mediaUrl, normalizeQuality, resolveVideoDelivery } from "./kit-video-media";
import type { KitVideoOptions, KitInspectOptions } from "./kit-video-transport";
import { resolveMovies123Link } from "./movies123";
import { publicFetch } from "./public-network";
import { inspectRaiPlay, resolveRaiPlay } from "./raiplay-playback";
import { streamingCommunityLink } from "./streamingcommunity";
import {
  inspectStreamingCommunity,
  resolveStreamingCommunity,
} from "./streamingcommunity-playback";
import { inspectTwitch, resolveTwitch } from "./twitch-playback";
import type { WebMediaMetadata, WebMediaSource } from "./web-media";

export async function resolveKitVideo(
  url: string,
  options: KitVideoOptions = {},
): Promise<WebMediaSource | undefined> {
  options.signal?.throwIfAborted();
  const source = mediaUrl(url);
  normalizeQuality(options.quality);
  const request = options.fetch ?? publicFetch;
  const host = new URL(source).hostname;

  const resolve = isMovies123Host(host)
    ? resolveMovies123Link
    : isAnimeSaturnHost(host)
      ? resolveAnimeSaturnLink
      : isAnimeUnityHost(host)
        ? resolveAnimeUnityLink
        : undefined;
  if (resolve) {
    const direct = await resolve(source, options.signal, request, options.subtitleLanguage);
    return resolveVideoDelivery(direct, options);
  }

  const scTarget = streamingCommunityLink(source, options.streamingCommunityOrigin);
  if (scTarget) return resolveStreamingCommunity(scTarget, options, request);

  const provider = providerForUrl(source);
  if (provider === "twitch") return resolveTwitch(source, options, request);
  if (provider === "raiplay") return resolveRaiPlay(source, options, request);
  return undefined;
}

export async function inspectKitVideo(
  url: string,
  options: KitInspectOptions = {},
): Promise<WebMediaMetadata | undefined> {
  options.signal?.throwIfAborted();
  const source = mediaUrl(url);
  const request = options.fetch ?? publicFetch;

  const scTarget = streamingCommunityLink(source, options.streamingCommunityOrigin);
  if (scTarget) return inspectStreamingCommunity(scTarget, options, request);

  const provider = providerForUrl(source);
  if (provider === "twitch") return inspectTwitch(source, options, request);
  if (provider === "raiplay") return inspectRaiPlay(source, options, request);
  return undefined;
}
