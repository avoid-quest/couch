import { linkTarget, providerForUrl } from "../shared/providers";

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
const searchKinds = [
  ...resultKinds,
  "music",
  "audio",
  "radio",
  "live",
] as const;
export type SearchKind = (typeof searchKinds)[number];
export type SearchRouteState = {
  query: string;
  source: string;
  kind?: SearchKind;
};
const sourceKinds: Record<string, readonly SearchKind[]> = {
  "Shared sources": ["live"],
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
  !kind ||
  source === "All" ||
  (sourceKinds[source] ?? searchKinds).includes(kind);

export function readSearchState(
  search: string | Record<string, string | string[] | undefined>
): SearchRouteState {
  let params: URLSearchParams;
  if (typeof search === "string") {
    params = new URLSearchParams(search);
  } else {
    const entries: [string, string][] = [];
    for (const [key, value] of Object.entries(search)) {
      if (value !== undefined)
        entries.push([key, Array.isArray(value) ? (value[0] ?? "") : value]);
    }
    params = new URLSearchParams(entries);
  }
  const kind = searchKinds.find((value) => value === params.get("kind"));
  return {
    ...(kind ? { kind } : {}),
    query: (params.get("q") ?? "").slice(0, 4096),
    source:
      searchSources.find((source) => source === params.get("source")) ?? "All",
  };
}

export function searchLocation(state: SearchRouteState) {
  const params = new URLSearchParams();
  if (state.query) params.set("q", state.query);
  if (state.kind && searchKinds.includes(state.kind))
    params.set("kind", state.kind);
  if (state.source !== "All" && searchSources.includes(state.source))
    params.set("source", state.source);
  return `/search${params.size ? `?${params}` : ""}`;
}

export function linkOf(value: string) {
  if (/^https?:\/\//iu.test(value)) {
    try {
      return new URL(value).hostname ? value : undefined;
    } catch {
      return;
    }
  }
  if (/\s/u.test(value)) return;
  const url = `https://${value}`;
  return providerForUrl(url) || linkTarget(url) ? url : undefined;
}
export const isLink = (value: string) => !!linkOf(value);

export function typedRow(text: string, connected: boolean) {
  const pasted = linkOf(text.trim());
  if (!pasted || !connected) return;
  return linkTarget(pasted)?.shape === "page" ? "link:open" : "link:play";
}
