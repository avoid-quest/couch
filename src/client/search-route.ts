import { linkTarget, providerForUrl } from "../shared/providers";

/** The scope of what the house has: saved, played, up next. */
export const houseSource = "Saved and played";
const searchSources = [
  "All",
  houseSource,
  "Shared sources",
  "YouTube",
  "Bandcamp",
  "SoundCloud",
  "Mixcloud",
  "Spotify",
  "Radio archives",
  "RaiPlay",
  "StreamingCommunity",
  "123MoviesFree",
  "AnimeSaturn",
  "AnimeUnity",
  "Live TV",
  "avoid radio",
  "Radio playlists",
  "Radio directory",
  "Twitch",
];
/** The kinds results stand under, in the page's and the palette's one order. */
export const resultKinds = [
  "songs",
  "albums",
  "films",
  "videos",
  "mixes",
  "stations",
  "channels",
] as const;
export type ResultKind = (typeof resultKinds)[number];
/** What Search narrows by: a kind, or a wider set that addresses and typed names know (`kind=audio`, an identified song's). */
const searchKinds = [...resultKinds, "music", "audio", "radio", "live"] as const;
export type SearchKind = (typeof searchKinds)[number];
export type SearchRouteState = { query: string; source: string; kind?: SearchKind };
/** The kinds each source can return, so a kind waits on, and reports problems from, only the sources that could answer it. */
const sourceKinds: Record<string, readonly SearchKind[]> = {
  "Shared sources": ["live"],
  // A release on an artist's own "- Topic" channel is a song.
  YouTube: ["videos", "channels", "songs", "live", "audio"],
  Bandcamp: ["albums", "songs", "music", "audio"],
  SoundCloud: ["songs", "mixes", "music", "audio"],
  Mixcloud: ["mixes", "music", "audio"],
  Spotify: ["songs", "albums", "channels", "music", "audio"],
  "Radio archives": ["mixes", "music", "audio"],
  Twitch: ["channels", "live"],
  RaiPlay: ["films", "videos", "stations", "live"],
  StreamingCommunity: ["films"],
  "123MoviesFree": ["films"],
  AnimeSaturn: ["films"],
  AnimeUnity: ["films"],
  "Live TV": ["stations", "live"],
  "avoid radio": ["stations", "radio"],
  "Radio playlists": ["stations", "radio"],
  "Radio directory": ["stations", "radio"],
};
export const canReturn = (source: string, kind?: SearchKind) =>
  !kind || source === "All" || (sourceKinds[source] ?? searchKinds).includes(kind);

export function readSearchState(
  search: string | Record<string, string | string[] | undefined>,
): SearchRouteState {
  let params: URLSearchParams;
  if (typeof search === "string") {
    params = new URLSearchParams(search);
  } else {
    const entries: [string, string][] = [];
    for (const [key, value] of Object.entries(search)) {
      if (value !== undefined) entries.push([key, Array.isArray(value) ? (value[0] ?? "") : value]);
    }
    params = new URLSearchParams(entries);
  }
  const kind = searchKinds.find((value) => value === params.get("kind"));
  return {
    ...(kind ? { kind } : {}),
    query: (params.get("q") ?? "").slice(0, 4096),
    source: searchSources.find((source) => source === params.get("source")) ?? "All",
  };
}

export function searchLocation(state: SearchRouteState) {
  const params = new URLSearchParams();
  if (state.query) params.set("q", state.query);
  if (state.kind && searchKinds.includes(state.kind)) params.set("kind", state.kind);
  if (state.source !== "All" && searchSources.includes(state.source))
    params.set("source", state.source);
  return `/search${params.size ? `?${params}` : ""}`;
}

/**
 * A pasted web address, which opens as a page or as media rather than searching: as typed with its scheme, or as https
 * when it starts with a host one of Couch's sources knows (`soundcloud.com/…`), as people copy it. Words are never a link.
 */
export function linkOf(value: string) {
  if (/^https?:\/\//i.test(value)) {
    try {
      return new URL(value).hostname ? value : undefined;
    } catch {
      return;
    }
  }
  if (/\s/.test(value)) return;
  const url = `https://${value}`;
  return providerForUrl(url) || linkTarget(url) ? url : undefined;
}
export const isLink = (value: string) => !!linkOf(value);

/**
 * The row Search's Enter does before the keys, the pointer or the TV's focus choose one: a pasted link's first verb
 * (Open for a page, else Play), or none, which opens the results. A suggestion is never chosen for what was typed.
 */
export function typedRow(text: string, connected: boolean) {
  const pasted = linkOf(text.trim());
  if (!pasted || !connected) return;
  return linkTarget(pasted)?.shape === "page" ? "link:open" : "link:play";
}
