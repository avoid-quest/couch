import * as kitVideo from "../src/server/kit-video";
import type { KitInspectOptions, KitVideoOptions } from "../src/server/kit-video-transport";
import { catalogueTransport } from "../src/server/providers/http";
import * as video from "../src/server/providers/video";
import * as delivery from "../src/server/video-delivery";

type Site = { fetch: typeof fetch };
// Resolution reads every page and playlist from `fetch`, the test's site, through Core's transport seam.
export function resolveKitVideo(url: string, { fetch, ...options }: KitVideoOptions & Site) {
  catalogueTransport.fetch = fetch;
  return kitVideo.resolveKitVideo(url, options);
}

export function inspectKitVideo(url: string, { fetch, ...options }: KitInspectOptions & Site) {
  catalogueTransport.fetch = fetch;
  return kitVideo.inspectKitVideo(url, options);
}

// A catalogue read or resolution that takes the test's site after its signal.
const withSite =
  <I, R, A extends unknown[]>(read: (input: I, signal?: AbortSignal, ...rest: A) => Promise<R>) =>
  (input: I, signal: AbortSignal | undefined, site: typeof fetch, ...rest: A) => {
    catalogueTransport.fetch = site;
    return read(input, signal, ...rest);
  };

export const browseAnimeUnity = withSite(video.browseAnimeUnity);
export const loadAnimeUnityList = withSite(video.loadAnimeUnityList);
export const animeUnityTitle = withSite(video.animeUnityTitle);
export const browseAnimeSaturn = withSite(video.browseAnimeSaturn);
export const loadAnimeSaturnList = withSite(video.loadAnimeSaturnList);
export const animeSaturnTitle = withSite(video.animeSaturnTitle);
export const browseMovies123 = withSite(video.browseMovies123);
export const loadMovies123List = withSite(video.loadMovies123List);
export const movies123Title = withSite(video.movies123Title);
export const resolveAnimeUnityLink = withSite(delivery.resolveAnimeUnityLink);
export const resolveAnimeSaturnLink = withSite(delivery.resolveAnimeSaturnLink);
export const resolveMovies123Link = withSite(delivery.resolveMovies123Link);
