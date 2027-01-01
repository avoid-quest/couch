import { Bandcamp } from "@avoid.quest/sources/bandcamp";
import { SoundCloud } from "@avoid.quest/sources/soundcloud";
import type { CollectionLink, MediaCollection, MediaShape, CoverSizes } from "./media";
import { isStreamingCommunityHost } from "./streamingcommunity";
import { isAnimeSaturnHost, animeSaturnPageUrl } from "./animesaturn";
import { isAnimeUnityHost, animeUnityPageUrl } from "./animeunity";
import { isMovies123Host, movies123PageUrl } from "./movies123";
import { archiveLink, isArchiveHost, isStationSite } from "./archives";
import { isMixcloudHost, mixcloudLink } from "./mixcloud";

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
// Include every occurrence on YouTube's final supported page.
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
  /** Canonical containing list, with its zero-based occurrence when known. */
  collection?: MediaCollection;
  duration?: number;
  /** When it came out (ISO 8601), where its source says so. */
  publishedAt?: string;
  live?: boolean;
  /** The same recording's pages on other sources (a radio episode's Mixcloud and SoundCloud uploads), so search shows it once. */
  copies?: string[];
};

export type ProviderPage = {
  item?: ProviderItem;
  items: ProviderItem[];
  /** How many items the whole list holds, when the source says (a paged list shows only its first). */
  count?: number;
  nextCursor?: string;
  /** The last page of a list that starts with its oldest (a long anime's episodes): its newest are there. */
  lastCursor?: string;
  title?: string;
  thumbnail?: string;
  images?: CoverSizes;
  description?: string;
  subtitle?: string;
  parent?: CollectionLink;
};
export type BrowseRequest = { query?: string; url?: string; cursor?: string };

/** A section of a page (RaiPlay's "In Diretta" on its front page): that page's row, not a programme to save. */
export const pageSection = (item: Pick<ProviderItem, "provider" | "url">) =>
  item.provider === "raiplay" && /#block=/.test(item.url);

// RaiPlay names an episode's programme after its season ("St 2026/27 - Blob", "St 2025 Ep 1 - Il Collegio",
// "St 1 Ep 1 - Mare fuori"), which says nothing a viewer needs.
export const raiPlaySeason = /^St\s+\d+(?:\/\d{2})?(?:\s+Ep\s+\d+)?\s+-\s+/;

export const providerShape = (item: Pick<ProviderItem, "kind">): MediaShape =>
  item.kind === "media" ? "atom" : "playlist";
// Lightweight title refresh from StreamingCommunity's preview endpoint. The
// caller keeps the item's own name and link; the site's preview omits both.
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
      ["youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com"].includes(
        url.hostname,
      ) &&
      ["/playlist", "/watch"].includes(url.pathname.replace(/\/$/, "")) &&
      /^[A-Za-z0-9_-]{10,100}$/.test(url.searchParams.get("list") ?? "")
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
// Host classification is pure and search checks hundreds of URLs across a handful of domains.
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
      if (domains.some((domain) => hostname === domain || hostname.endsWith(`.${domain}`))) {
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
  if ((url.protocol !== "http:" && url.protocol !== "https:") || url.username || url.password)
    return;
  return providerForHost(url.hostname);
}

export function providerForUrl(value: string): ProviderId | undefined {
  if (!value) return;
  try {
    return providerForParsedUrl(new URL(value));
  } catch {
    return;
  }
}

function publicProviderMedia(
  value: string,
): { provider: ProviderId; url: string; parsed?: URL } | undefined {
  if (value.length > 2048 || /[\u0000-\u0020\u007f\\]/.test(value)) return;
  try {
    const url = new URL(value),
      provider = providerForParsedUrl(url);
    if (!provider || url.port || url.hash) return;
    const path = url.pathname.replace(/\/$/, "");
    if (provider === "mixcloud" || provider === "archives") {
      const link = provider === "mixcloud" ? mixcloudLink(value) : archiveLink(value);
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
      return page && /^\/anime\/[^/]+\/\d+$/.test(page.pathname)
        ? { provider, url: page.href }
        : undefined;
    }
    if (provider === "movies123") {
      const page = movies123PageUrl(value);
      return page && (page.pathname.startsWith("/movie/") || page.searchParams.has("episode"))
        ? { provider, url: page.href }
        : undefined;
    }
    if (
      provider === "streamingcommunity" &&
      /^\/(?:[a-z]{2}\/)?(?:titles\/\d+(?:-[\w-]+)?|watch\/\d+)$/.test(path) &&
      (!url.search || (/^\?e=\d+$/.test(url.search) && /\/watch\/\d+$/.test(path)))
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
            : path.match(/^\/(?:shorts|live|embed)\/([^/]+)$/)?.[1];
      const publicQuery =
        !short && path === "/watch" ? /^\?v=[A-Za-z0-9_-]{11}$/.test(url.search) : !url.search;
      if (id && /^[A-Za-z0-9_-]{11}$/.test(id) && publicQuery)
        return { provider, url: `https://www.youtube.com/watch?v=${id}` };
    }
    if (provider === "spotify") {
      const link = spotifyLink(value);
      return link?.kind === "track" ? { provider, url: link.url } : undefined;
    }
    if (url.search) return;
    if (
      provider === "soundcloud" &&
      ["soundcloud.com", "www.soundcloud.com", "m.soundcloud.com"].includes(url.hostname) &&
      /^\/[a-z0-9_-]+\/[a-z0-9_-]+$/i.test(path) &&
      !/^\/(?:search|discover|you|stations|charts|library)\//i.test(path) &&
      !soundCloudTabs.test(path)
    )
      return { provider, url: `https://soundcloud.com${path}` };
    if (
      provider === "raiplay" &&
      ["raiplay.it", "www.raiplay.it"].includes(url.hostname) &&
      /^\/video\/\d{4}\/\d{2}\/[a-z0-9_%.-]+\.(?:html|json)$/i.test(path)
    )
      return { provider, url: `https://www.raiplay.it${path.replace(/\.json$/, ".html")}` };
    if (
      provider === "bandcamp" &&
      /^[a-z0-9-]+\.bandcamp\.com$/.test(url.hostname) &&
      /^\/track\/[a-z0-9-]+$/.test(path)
    )
      return { provider, url: `https://${url.hostname}${path}` };
    if (
      provider === "twitch" &&
      ["twitch.tv", "www.twitch.tv"].includes(url.hostname) &&
      /^\/videos\/\d+$/.test(path)
    )
      return { provider, url: `https://www.twitch.tv${path}` };
  } catch {
    /* Optional public metadata. */
  }
}

/** Public playable page only: never a direct stream, signed link or arbitrary provider path. */
export function publicProviderMediaUrl(value: string): string | undefined {
  return publicProviderMedia(value)?.url;
}

/**
 * The public page a link plays, less a YouTube share's or start time's extras (`si`, `t`): only those are known to be
 * harmless, so a link with any other extra or a fragment has no public page (a `token`, a SoundCloud `secret_token`).
 */
export function providerMediaPage(value: string): string | undefined {
  const page = publicProviderMediaUrl(value);
  if (page || value.length > 2048 || providerForUrl(value) !== "youtube") return page;
  try {
    const url = new URL(value);
    if (url.hash || [...url.searchParams.keys()].some((name) => !["v", "si", "t"].includes(name)))
      return;
    url.searchParams.delete("si");
    url.searchParams.delete("t");
    return publicProviderMediaUrl(url.href);
  } catch {
    return;
  }
}

const mediaIdentityCache = new Map<string, string | undefined>();
const maxMediaIdentityCache = 2000;

/** Which provider media a public page plays, the same across its healed domains and slugs; undefined when that isn't known. */
export function mediaIdentity(value: string) {
  if (mediaIdentityCache.has(value)) return mediaIdentityCache.get(value);
  const media = publicProviderMedia(value);
  let identity: string | undefined;
  if (media) {
    if (media.provider === "streamingcommunity") {
      const url = media.parsed ?? new URL(media.url);
      const title = url.pathname.match(/^\/(?:[a-z]{2}\/)?(?:titles|watch)\/(\d+)(?:-[\w-]+)?\/?$/);
      // Healing changes SC's origin; locale/slug changes do not change its title/episode IDs.
      identity = title
        ? `streamingcommunity:${title[1]}:${url.searchParams.get("e") ?? "film"}`
        : media.url;
    } else {
      identity = media.url;
    }
  }
  if (mediaIdentityCache.size >= maxMediaIdentityCache) mediaIdentityCache.clear();
  mediaIdentityCache.set(value, identity);
  return identity;
}

/** Whether a page publishes something New can read: a channel, an artist, a show or a programme, not an album or a playlist. */
export const publishes = (item: Pick<ProviderItem, "provider" | "kind" | "url">) =>
  (["youtube", "twitch", "bandcamp"].includes(item.provider) && item.kind === "channel") ||
  (["soundcloud", "mixcloud", "archives"].includes(item.provider) && item.kind !== "media") ||
  (item.provider === "raiplay" && item.kind === "collection" && !pageSection(item)) ||
  // Its genres and its archive are lists of everything.
  (item.provider === "streamingcommunity" &&
    item.kind === "collection" &&
    item.url.includes("/titles/"));

/** The sources that have only sound. */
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

const soundCloudHosts = ["soundcloud.com", "www.soundcloud.com", "m.soundcloud.com"];
// First path segments that are SoundCloud's own pages, not a profile.
const soundCloudPages =
  /^(?:search|discover|you|stations|charts|library|upload|pages|settings|messages|notifications|feed|people|tags|jobs|imprint|pro|connect|mobile|logout|signin|terms-of-use|popular)$/i;

// A profile's tabs: those that hold tracks play whole, those that hold sets are a page to choose from, and the others
// hold people. None of them is a track.
const soundCloudTrackTabs = "tracks|popular-tracks|reposts|likes";
const soundCloudSetTabs = "sets|albums";
const soundCloudTabs = new RegExp(
  `/(?:${soundCloudTrackTabs}|${soundCloudSetTabs}|comments|followers|following)$`,
  "i",
);
const soundCloudList = new RegExp(
  `^/([a-z0-9_-]+)(/sets/[a-z0-9_-]+|/(?:${soundCloudTrackTabs}))?$`,
  "i",
);
const soundCloudSets = new RegExp(`^https://soundcloud\\.com/[^/]+/(?:${soundCloudSetTabs})$`, "i");

/**
 * A public SoundCloud set (`/<user>/sets/<set>`), profile (`/<user>`) or a profile's tab of tracks (`/<user>/likes`),
 * canonical; never a private or reserved page.
 */
export function soundCloudListUrl(value: string): string | undefined {
  if (value.length > 2048 || /[\u0000-\u0020\u007f\\]/.test(value)) return;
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
    const path = url.pathname.replace(/\/$/, "");
    const match = soundCloudList.exec(path);
    if (!match || soundCloudPages.test(match[1]!)) return;
    return `https://soundcloud.com${path}`;
  } catch {
    return;
  }
}

// bandcamp.com's own pages, not a fan's.
const bandcampPages =
  /^(?:api|search|tag|tags|discover|login|signup|help|about|artists|fans|labels|terms_of_use|privacy|guide|gift_cards|settings|yum|feed|apps|developer|community|daily|EmbeddedPlayer|stream_redirect|download|cart|contact)$/i;

/** A Bandcamp fan's public collection (`bandcamp.com/<fan>`) or wishlist (`/<fan>/wishlist`), canonical. */
export function bandcampFanUrl(
  value: string,
): { url: string; fan: string; list: "collection" | "wishlist" } | undefined {
  if (value.length > 2048 || /[\u0000-\u0020\u007f\\]/.test(value)) return;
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
    const match = /^\/([a-z0-9_]{1,64})(\/wishlist)?\/?$/i.exec(url.pathname);
    if (!match || bandcampPages.test(match[1]!)) return;
    const fan = match[1]!.toLowerCase();
    return {
      url: `https://bandcamp.com/${fan}${match[2] ? "/wishlist" : ""}`,
      fan,
      list: match[2] ? "wishlist" : "collection",
    };
  } catch {
    return;
  }
}

/** A page of lists to choose from: a Bandcamp artist's or label's releases, a SoundCloud profile's sets or albums. */
export function listsPageUrl(value: string): string | undefined {
  const link = Bandcamp.parseUrl(value) ?? SoundCloud.parseUrl(value);
  return link?.kind === "artist" || soundCloudSets.test(link?.canonicalUrl ?? "")
    ? link?.canonicalUrl
    : undefined;
}

type SpotifyKind = "track" | "album" | "playlist" | "artist";

/** A Spotify track or list link (`open.spotify.com[/intl-xx]/<kind>/<id>`), canonical. */
export function spotifyLink(
  value: string,
): { url: string; kind: SpotifyKind; id: string } | undefined {
  if (value.length > 2048 || /[\u0000-\u0020\u007f\\]/.test(value)) return;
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
    const match =
      /^(?:\/intl-[a-z]{2}(?:-[a-z]{2})?)?\/(track|album|playlist|artist)\/([A-Za-z0-9]{22})\/?$/i.exec(
        url.pathname,
      );
    if (!match) return;
    const kind = match[1]!.toLowerCase() as SpotifyKind;
    return { url: `https://open.spotify.com/${kind}/${match[2]}`, kind, id: match[2]! };
  } catch {
    return;
  }
}

/**
 * What a pasted link is, from its URL alone (no fetch, so Enter is always safe): an `atom` plays by itself, a `playlist`
 * queues whole, a `page` (a channel, a series, a category) is opened to choose from, and a `station` (a radio's home
 * page) plays that radio live. Undefined: Couch's providers don't open it, and it plays as a webpage.
 */
export type LinkTarget = { provider: ProviderId; shape: MediaShape | "page" | "station" };
type LinkClassifier = (url: string) => LinkTarget | undefined;

// A pasted video's own page, as its source reads it: one found from its list (YouTube's `watch?v=…&list=…`) is read as
// itself, not the list, and a RaiPlay video without a share's tracking (`?wt_mc=…`), which RaiPlay's catalog refuses.
export const pastedPage = (url: string, target: LinkTarget | undefined) => {
  if (target?.shape !== "atom") return url;
  const page = new URL(url);
  // Only a link that names its video: a `watch?list=…` alone stays the list.
  if (target.provider === "youtube" && /^[\w-]{11}$/.test(page.searchParams.get("v") ?? "")) {
    page.searchParams.delete("list");
    page.searchParams.delete("index");
  }
  if (target.provider === "raiplay") page.search = page.hash = "";
  return page.href;
};

// Twitch's own pages at a channel's place in its addresses.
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
/** A Twitch channel's login from its page's address (twitch.tv/<login>); none for a directory, a category or a video. */
export function twitchChannelLogin(value: string) {
  try {
    const url = new URL(value);
    if (!["twitch.tv", "www.twitch.tv", "m.twitch.tv"].includes(url.hostname)) return;
    const login = decodeURIComponent(url.pathname).replace(/\/$/, "").slice(1);
    return /^[a-z\d_]{1,25}$/i.test(login) && !twitchPages.includes(login.toLowerCase())
      ? login.toLowerCase()
      : undefined;
  } catch {
    return;
  }
}

/** Whether a channel's page says it streams now: its stream, live, is among its items. */
export const liveOnPage = (page: Pick<ProviderPage, "items">) =>
  page.items.some((item) => item.live);

function builtInLink(value: string): LinkTarget | undefined {
  const provider = providerForUrl(value);
  if (!provider) return;
  const path = new URL(value).pathname.replace(/\/$/, "");
  // Twitch pages list only channels and categories; a VOD or a clip plays as a webpage.
  if (provider === "twitch")
    return path.startsWith("/videos/") ||
      /\/clip\//.test(path) ||
      new URL(value).hostname === "clips.twitch.tv"
      ? undefined
      : { provider, shape: "page" };
  if (provider === "spotify") {
    const link = spotifyLink(value);
    return link && { provider, shape: link.kind === "track" ? "atom" : "playlist" };
  }
  if (provider === "youtube" && isYouTubePlaylistUrl(value))
    return { provider, shape: path === "/playlist" ? "playlist" : "atom" };
  // Share links carry tracking and start-time parameters (`?si=`, `&t=`) that don't change what plays.
  const page = new URL(value);
  page.hash = "";
  if (provider === "youtube") {
    const v = page.searchParams.get("v");
    page.search = path === "/watch" && v ? `?v=${encodeURIComponent(v)}` : "";
  } else if (["soundcloud", "bandcamp", "raiplay"].includes(provider)) page.search = "";
  if (publicProviderMediaUrl(page.href)) return { provider, shape: "atom" };
  if (provider === "soundcloud")
    return soundCloudListUrl(value)
      ? { provider, shape: "playlist" }
      : listsPageUrl(value)
        ? { provider, shape: "page" }
        : undefined;
  if (provider === "bandcamp")
    return /^[a-z0-9-]+\.bandcamp\.com$/i.test(new URL(value).hostname) &&
      /^\/album\/[a-z0-9_-]+$/i.test(path)
      ? { provider, shape: "playlist" }
      : bandcampFanUrl(value)
        ? { provider, shape: "playlist" }
        : listsPageUrl(value)
          ? { provider, shape: "page" }
          : undefined;
  return { provider, shape: "page" };
}

/** Each host's classifier, first match wins. */
const linkClassifiers: LinkClassifier[] = [
  (value) => {
    const link = archiveLink(value) ?? mixcloudLink(value);
    return link && { provider: link.provider, shape: link.shape };
  },
  // A station's pages other than its episodes and shows, its home page first, play the station live.
  (value) =>
    isStationSite(new URL(value).hostname) ? { provider: "archives", shape: "station" } : undefined,
  builtInLink,
];

export function linkTarget(value: string): LinkTarget | undefined {
  try {
    const url = new URL(value);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return;
  } catch {
    return;
  }
  for (const classify of linkClassifiers) {
    const target = classify(value);
    if (target) return target;
  }
}
