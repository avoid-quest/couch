import { Bandcamp } from "@avoid.quest/sources/bandcamp";
import { SoundCloud } from "@avoid.quest/sources/soundcloud";

import { isAnimeSaturnHost, animeSaturnPageUrl } from "./animesaturn";
import { isAnimeUnityHost, animeUnityPageUrl } from "./animeunity";
import { archiveLink, isArchiveHost, isStationSite } from "./archives";
import type {
  CollectionLink,
  MediaCollection,
  MediaShape,
  CoverSizes,
} from "./media";
import { isMixcloudHost, mixcloudLink } from "./mixcloud";
import { isMovies123Host, movies123PageUrl } from "./movies123";
import { isStreamingCommunityHost } from "./streamingcommunity";

export type ProviderId =
  | "youtube"
  | "twitch"
  | "raiplay"
  | "bandcamp"
  | "soundcloud"
  | "streamingcommunity"
  | "movies123"
  | "animesaturn"
  | "animeunity"
  | "mixcloud"
  | "archives"
  | "spotify";
export type VideoQuality = "auto" | "best" | "1080p" | "720p" | "480p";

export const providerPageSize = 24;
export const youtubeMaxOffset = 2_400;
export const maxCollectionIndex = youtubeMaxOffset + providerPageSize - 1;

export type ProviderItem = {
  id: string;
  provider: ProviderId;
  kind: "media" | "collection" | "channel";
  title: string;
  url: string;
  thumbnail?: string;
  images?: CoverSizes;
  description?: string;
  subtitle?: string;
  creator?: CollectionLink;
  collection?: MediaCollection;
  duration?: number;
  publishedAt?: string;
  live?: boolean;
  copies?: string[];
};

export type ProviderPage = {
  item?: ProviderItem;
  items: ProviderItem[];
  count?: number;
  nextCursor?: string;
  lastCursor?: string;
  title?: string;
  thumbnail?: string;
  images?: CoverSizes;
  description?: string;
  subtitle?: string;
  parent?: CollectionLink;
};
export type BrowseRequest = { query?: string; url?: string; cursor?: string };

export const pageSection = (item: Pick<ProviderItem, "provider" | "url">) =>
  item.provider === "raiplay" && /#block=/u.test(item.url);

export const raiPlaySeason = /^St\s+\d+(?:\/\d{2})?(?:\s+Ep\s+\d+)?\s+-\s+/u;

export const providerShape = (item: Pick<ProviderItem, "kind">): MediaShape =>
  item.kind === "media" ? "atom" : "playlist";
export type StreamingCommunityPreview = {
  id: number;
  kind: "movie" | "series";
  year?: string;
  quality?: string;
  runtime?: number;
  seasonsCount?: number;
  plot?: string;
  genres: string[];
  thumbnail?: string;
};

export function isYouTubePlaylistUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      ["https:", "http:"].includes(url.protocol) &&
      !url.username &&
      !url.password &&
      !url.port &&
      [
        "youtube.com",
        "www.youtube.com",
        "m.youtube.com",
        "music.youtube.com",
      ].includes(url.hostname) &&
      ["/playlist", "/watch"].includes(url.pathname.replace(/\/$/u, "")) &&
      /^[A-Za-z0-9_-]{10,100}$/u.test(url.searchParams.get("list") ?? "")
    );
  } catch {
    return false;
  }
}

const providerDomains: readonly (readonly [ProviderId, readonly string[]])[] = [
  ["youtube", ["youtube.com", "youtu.be"]],
  ["twitch", ["twitch.tv"]],
  ["raiplay", ["raiplay.it"]],
  ["bandcamp", ["bandcamp.com"]],
  ["soundcloud", ["soundcloud.com"]],
  ["spotify", ["open.spotify.com"]],
];
const hostProviderCache = new Map<string, ProviderId | undefined>();
const maxHostProviderCache = 512;

function providerForHost(hostname: string): ProviderId | undefined {
  if (hostProviderCache.has(hostname)) return hostProviderCache.get(hostname);
  let found: ProviderId | undefined;
  if (isStreamingCommunityHost(hostname)) found = "streamingcommunity";
  else if (isMovies123Host(hostname)) found = "movies123";
  else if (isAnimeSaturnHost(hostname)) found = "animesaturn";
  else if (isAnimeUnityHost(hostname)) found = "animeunity";
  else if (isMixcloudHost(hostname)) found = "mixcloud";
  else if (isArchiveHost(hostname)) found = "archives";
  else {
    for (const [provider, domains] of providerDomains) {
      if (
        domains.some(
          (domain) => hostname === domain || hostname.endsWith(`.${domain}`)
        )
      ) {
        found = provider;
        break;
      }
    }
  }
  if (hostProviderCache.size >= maxHostProviderCache) hostProviderCache.clear();
  hostProviderCache.set(hostname, found);
  return found;
}

function providerForParsedUrl(url: URL): ProviderId | undefined {
  if (
    (url.protocol !== "http:" && url.protocol !== "https:") ||
    url.username ||
    url.password
  )
    return;
  return providerForHost(url.hostname);
}

export function providerForUrl(value: string): ProviderId | undefined {
  if (!value) return;
  try {
    return providerForParsedUrl(new URL(value));
  } catch {}
}

export function spotifyLink(
  value: string
): { url: string; kind: SpotifyKind; id: string } | undefined {
  if (value.length > 2048 || /[\u0000-\u0020\u007f\\]/u.test(value)) return;
  try {
    const url = new URL(value);
    if (
      !["http:", "https:"].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.port ||
      url.hostname !== "open.spotify.com"
    )
      return;
    const { name, id } =
      /^(?:\/intl-[a-z]{2}(?:-[a-z]{2})?)?\/(?<name>track|album|playlist|artist)\/(?<id>[A-Za-z0-9]{22})\/?$/iu.exec(
        url.pathname
      )?.groups ?? {};
    const kind = spotifyKinds.find((own) => own === name?.toLowerCase());
    if (!kind || !id) return;
    return { url: `https://open.spotify.com/${kind}/${id}`, kind, id };
  } catch {}
}

function publicProviderMedia(
  value: string
): { provider: ProviderId; url: string; parsed?: URL } | undefined {
  if (value.length > 2048 || /[\u0000-\u0020\u007f\\]/u.test(value)) return;
  try {
    const url = new URL(value),
      provider = providerForParsedUrl(url);
    if (!provider || url.port || url.hash) return;
    const path = url.pathname.replace(/\/$/u, "");
    if (provider === "mixcloud" || provider === "archives") {
      const link =
        provider === "mixcloud" ? mixcloudLink(value) : archiveLink(value);
      return link?.shape === "atom" ? { provider, url: link.url } : undefined;
    }
    if (provider === "animesaturn") {
      const page = animeSaturnPageUrl(value);
      return page && !page.pathname.startsWith("/anime/")
        ? { provider, url: page.href }
        : undefined;
    }
    if (provider === "animeunity") {
      const page = animeUnityPageUrl(value);
      return page && /^\/anime\/[^/]+\/\d+$/u.test(page.pathname)
        ? { provider, url: page.href }
        : undefined;
    }
    if (provider === "movies123") {
      const page = movies123PageUrl(value);
      return page &&
        (page.pathname.startsWith("/movie/") ||
          page.searchParams.has("episode"))
        ? { provider, url: page.href }
        : undefined;
    }
    if (
      provider === "streamingcommunity" &&
      /^\/(?:[a-z]{2}\/)?(?:titles\/\d+(?:-[\w-]+)?|watch\/\d+)$/u.test(path) &&
      (!url.search ||
        (/^\?e=\d+$/u.test(url.search) && /\/watch\/\d+$/u.test(path)))
    )
      return { provider, url: url.href, parsed: url };
    if (provider === "youtube") {
      if (
        ![
          "youtube.com",
          "www.youtube.com",
          "m.youtube.com",
          "music.youtube.com",
          "youtu.be",
          "www.youtu.be",
        ].includes(url.hostname)
      )
        return;
      const short = url.hostname.endsWith("youtu.be"),
        id = short
          ? path.slice(1)
          : path === "/watch"
            ? url.searchParams.get("v")
            : path.match(/^\/(?:shorts|live|embed)\/(?<id>[^/]+)$/u)?.groups
                ?.id;
      const publicQuery =
        !short && path === "/watch"
          ? /^\?v=[A-Za-z0-9_-]{11}$/u.test(url.search)
          : !url.search;
      if (id && /^[A-Za-z0-9_-]{11}$/u.test(id) && publicQuery)
        return { provider, url: `https://www.youtube.com/watch?v=${id}` };
    }
    if (provider === "spotify") {
      const link = spotifyLink(value);
      return link?.kind === "track" ? { provider, url: link.url } : undefined;
    }
    if (url.search) return;
    if (
      provider === "soundcloud" &&
      ["soundcloud.com", "www.soundcloud.com", "m.soundcloud.com"].includes(
        url.hostname
      ) &&
      /^\/[a-z0-9_-]+\/[a-z0-9_-]+$/iu.test(path) &&
      !/^\/(?:search|discover|you|stations|charts|library)\//iu.test(path) &&
      !soundCloudTabs.test(path)
    )
      return { provider, url: `https://soundcloud.com${path}` };
    if (
      provider === "raiplay" &&
      ["raiplay.it", "www.raiplay.it"].includes(url.hostname) &&
      /^\/video\/\d{4}\/\d{2}\/[a-z0-9_%.-]+\.(?:html|json)$/iu.test(path)
    )
      return {
        provider,
        url: `https://www.raiplay.it${path.replace(/\.json$/u, ".html")}`,
      };
    if (
      provider === "bandcamp" &&
      /^[a-z0-9-]+\.bandcamp\.com$/u.test(url.hostname) &&
      /^\/track\/[a-z0-9-]+$/u.test(path)
    )
      return { provider, url: `https://${url.hostname}${path}` };
    if (
      provider === "twitch" &&
      ["twitch.tv", "www.twitch.tv"].includes(url.hostname) &&
      /^\/videos\/\d+$/u.test(path)
    )
      return { provider, url: `https://www.twitch.tv${path}` };
  } catch {}
}

export function publicProviderMediaUrl(value: string): string | undefined {
  return publicProviderMedia(value)?.url;
}

export function providerMediaPage(value: string): string | undefined {
  const page = publicProviderMediaUrl(value);
  if (page || value.length > 2048 || providerForUrl(value) !== "youtube")
    return page;
  try {
    const url = new URL(value);
    if (
      url.hash ||
      [...url.searchParams.keys()].some(
        (name) => !["v", "si", "t"].includes(name)
      )
    )
      return;
    url.searchParams.delete("si");
    url.searchParams.delete("t");
    return publicProviderMediaUrl(url.href);
  } catch {}
}

const mediaIdentityCache = new Map<string, string | undefined>();
const maxMediaIdentityCache = 2000;

export function mediaIdentity(value: string) {
  if (mediaIdentityCache.has(value)) return mediaIdentityCache.get(value);
  const media = publicProviderMedia(value);
  let identity: string | undefined;
  if (media) {
    if (media.provider === "streamingcommunity") {
      const url = media.parsed ?? new URL(media.url);
      const id = url.pathname.match(
        /^\/(?:[a-z]{2}\/)?(?:titles|watch)\/(?<id>\d+)(?:-[\w-]+)?\/?$/u
      )?.groups?.id;
      identity = id
        ? `streamingcommunity:${id}:${url.searchParams.get("e") ?? "film"}`
        : media.url;
    } else {
      identity = media.url;
    }
  }
  if (mediaIdentityCache.size >= maxMediaIdentityCache)
    mediaIdentityCache.clear();
  mediaIdentityCache.set(value, identity);
  return identity;
}

export const publishes = (
  item: Pick<ProviderItem, "provider" | "kind" | "url">
) =>
  (["youtube", "twitch", "bandcamp"].includes(item.provider) &&
    item.kind === "channel") ||
  (["soundcloud", "mixcloud", "archives"].includes(item.provider) &&
    item.kind !== "media") ||
  (item.provider === "raiplay" &&
    item.kind === "collection" &&
    !pageSection(item)) ||
  (item.provider === "streamingcommunity" &&
    item.kind === "collection" &&
    item.url.includes("/titles/"));

export const musicProviders: ReadonlySet<ProviderId> = new Set([
  "bandcamp",
  "soundcloud",
  "mixcloud",
  "archives",
  "spotify",
]);

export const providerNames: Record<ProviderId, string> = {
  youtube: "YouTube",
  raiplay: "RaiPlay",
  twitch: "Twitch",
  bandcamp: "Bandcamp",
  soundcloud: "SoundCloud",
  streamingcommunity: "StreamingCommunity",
  movies123: "123MoviesFree",
  animesaturn: "AnimeSaturn",
  animeunity: "AnimeUnity",
  mixcloud: "Mixcloud",
  archives: "Radio archives",
  spotify: "Spotify",
};

export const isProviderId = (value: unknown): value is ProviderId =>
  typeof value === "string" && Object.hasOwn(providerNames, value);

const soundCloudHosts = [
  "soundcloud.com",
  "www.soundcloud.com",
  "m.soundcloud.com",
];
const soundCloudPages =
  /^(?:search|discover|you|stations|charts|library|upload|pages|settings|messages|notifications|feed|people|tags|jobs|imprint|pro|connect|mobile|logout|signin|terms-of-use|popular)$/iu;

const soundCloudTrackTabs = "tracks|popular-tracks|reposts|likes";
const soundCloudSetTabs = "sets|albums";
const soundCloudTabs = new RegExp(
  `/(?:${soundCloudTrackTabs}|${soundCloudSetTabs}|comments|followers|following)$`,
  "iu"
);
const soundCloudList = new RegExp(
  `^/([a-z0-9_-]+)(/sets/[a-z0-9_-]+|/(?:${soundCloudTrackTabs}))?$`,
  "iu"
);
const soundCloudSets = new RegExp(
  `^https://soundcloud\\.com/[^/]+/(?:${soundCloudSetTabs})$`,
  "iu"
);

export function soundCloudListUrl(value: string): string | undefined {
  if (value.length > 2048 || /[\u0000-\u0020\u007f\\]/u.test(value)) return;
  try {
    const url = new URL(value);
    if (
      !["http:", "https:"].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.port ||
      !soundCloudHosts.includes(url.hostname) ||
      url.searchParams.has("secret_token")
    )
      return;
    const path = url.pathname.replace(/\/$/u, "");
    const user = soundCloudList.exec(path)?.[1];
    if (!user || soundCloudPages.test(user)) return;
    return `https://soundcloud.com${path}`;
  } catch {}
}

const bandcampPages =
  /^(?:api|search|tag|tags|discover|login|signup|help|about|artists|fans|labels|terms_of_use|privacy|guide|gift_cards|settings|yum|feed|apps|developer|community|daily|EmbeddedPlayer|stream_redirect|download|cart|contact)$/iu;

export function bandcampFanUrl(
  value: string
): { url: string; fan: string; list: "collection" | "wishlist" } | undefined {
  if (value.length > 2048 || /[\u0000-\u0020\u007f\\]/u.test(value)) return;
  try {
    const url = new URL(value);
    if (
      !["http:", "https:"].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.port ||
      !["bandcamp.com", "www.bandcamp.com"].includes(url.hostname)
    )
      return;
    const { name, wishlist } =
      /^\/(?<name>[a-z0-9_]{1,64})(?<wishlist>\/wishlist)?\/?$/iu.exec(
        url.pathname
      )?.groups ?? {};
    if (!name || bandcampPages.test(name)) return;
    const fan = name.toLowerCase();
    return {
      url: `https://bandcamp.com/${fan}${wishlist ? "/wishlist" : ""}`,
      fan,
      list: wishlist ? "wishlist" : "collection",
    };
  } catch {}
}

export function listsPageUrl(value: string): string | undefined {
  const link = Bandcamp.parseUrl(value) ?? SoundCloud.parseUrl(value);
  return link?.kind === "artist" ||
    soundCloudSets.test(link?.canonicalUrl ?? "")
    ? link?.canonicalUrl
    : undefined;
}

const spotifyKinds = ["track", "album", "playlist", "artist"] as const;
type SpotifyKind = (typeof spotifyKinds)[number];

export type LinkTarget = {
  provider: ProviderId;
  shape: MediaShape | "page" | "station";
};
type LinkClassifier = (url: string) => LinkTarget | undefined;

export const pastedPage = (url: string, target: LinkTarget | undefined) => {
  if (target?.shape !== "atom") return url;
  const page = new URL(url);
  if (
    target.provider === "youtube" &&
    /^[\w-]{11}$/u.test(page.searchParams.get("v") ?? "")
  ) {
    page.searchParams.delete("list");
    page.searchParams.delete("index");
  }
  if (target.provider === "raiplay") page.search = page.hash = "";
  return page.href;
};

const twitchPages = [
  "directory",
  "videos",
  "search",
  "settings",
  "downloads",
  "login",
  "signup",
  "subscriptions",
];
export function twitchChannelLogin(value: string) {
  try {
    const url = new URL(value);
    if (!["twitch.tv", "www.twitch.tv", "m.twitch.tv"].includes(url.hostname))
      return;
    const login = decodeURIComponent(url.pathname).replace(/\/$/u, "").slice(1);
    return /^[a-zA-Z\d_]{1,25}$/u.test(login) &&
      !twitchPages.includes(login.toLowerCase())
      ? login.toLowerCase()
      : undefined;
  } catch {}
}

export const liveOnPage = (page: Pick<ProviderPage, "items">) =>
  page.items.some((item) => item.live);

function builtInLink(value: string): LinkTarget | undefined {
  const provider = providerForUrl(value);
  if (!provider) return;
  const path = new URL(value).pathname.replace(/\/$/u, "");
  if (provider === "twitch")
    return path.startsWith("/videos/") ||
      /\/clip\//u.test(path) ||
      new URL(value).hostname === "clips.twitch.tv"
      ? undefined
      : { provider, shape: "page" };
  if (provider === "spotify") {
    const link = spotifyLink(value);
    return (
      link && { provider, shape: link.kind === "track" ? "atom" : "playlist" }
    );
  }
  if (provider === "youtube" && isYouTubePlaylistUrl(value))
    return { provider, shape: path === "/playlist" ? "playlist" : "atom" };
  const page = new URL(value);
  page.hash = "";
  if (provider === "youtube") {
    const v = page.searchParams.get("v");
    page.search = path === "/watch" && v ? `?v=${encodeURIComponent(v)}` : "";
  } else if (["soundcloud", "bandcamp", "raiplay"].includes(provider))
    page.search = "";
  if (publicProviderMediaUrl(page.href)) return { provider, shape: "atom" };
  if (provider === "soundcloud")
    return soundCloudListUrl(value)
      ? { provider, shape: "playlist" }
      : listsPageUrl(value)
        ? { provider, shape: "page" }
        : undefined;
  if (provider === "bandcamp")
    return /^[a-z0-9-]+\.bandcamp\.com$/iu.test(new URL(value).hostname) &&
      /^\/album\/[a-z0-9_-]+$/iu.test(path)
      ? { provider, shape: "playlist" }
      : bandcampFanUrl(value)
        ? { provider, shape: "playlist" }
        : listsPageUrl(value)
          ? { provider, shape: "page" }
          : undefined;
  return { provider, shape: "page" };
}

const linkClassifiers: LinkClassifier[] = [
  (value) => {
    const link = archiveLink(value) ?? mixcloudLink(value);
    return link && { provider: link.provider, shape: link.shape };
  },
  (value) =>
    isStationSite(new URL(value).hostname)
      ? { provider: "archives", shape: "station" }
      : undefined,
  builtInLink,
];

export function linkTarget(value: string): LinkTarget | undefined {
  try {
    const url = new URL(value);
    if (
      !["http:", "https:"].includes(url.protocol) ||
      url.username ||
      url.password
    )
      return;
  } catch {
    return;
  }
  for (const classify of linkClassifiers) {
    const target = classify(value);
    if (target) return target;
  }
}
