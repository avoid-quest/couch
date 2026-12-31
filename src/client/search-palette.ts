import { searchWords } from "@avoid.quest/sources";
import { canReturn, searchRelevance, type SearchKind, type SearchRouteState } from "./search";

/** What a search is narrowed to before it runs: the results page's kind and source, or none. */
export type SearchScope = Pick<SearchRouteState, "kind" | "source">;
export type Scope = {
  label: string;
  words: string[];
  /** It answers to its name, and stands in the row only while it is chosen. */
  typed?: boolean;
} & ({ kind: SearchKind; source?: never } | { source: string; kind?: never });

const kindLabels: Record<SearchKind, string> = {
  songs: "Songs",
  albums: "Albums",
  films: "Films",
  videos: "Videos",
  mixes: "Mixes",
  stations: "Stations",
  channels: "Channels",
  music: "Music",
  audio: "Audio",
  radio: "Radio",
  live: "Streams",
};
// The kinds in the results' order, then the sources; each answers to its name and the short forms people type.
const scopes: Scope[] = [
  { kind: "songs", label: kindLabels.songs, words: ["song", "tracks", "track"] },
  { kind: "albums", label: kindLabels.albums, words: ["album"] },
  { kind: "films", label: kindLabels.films, words: ["film", "movies", "movie", "series", "shows"] },
  { kind: "videos", label: kindLabels.videos, words: ["video"] },
  { kind: "mixes", label: kindLabels.mixes, words: ["mix"] },
  { kind: "stations", label: kindLabels.stations, words: ["station", "fm"] },
  { kind: "channels", label: kindLabels.channels, words: ["channel", "artists", "artist"] },
  { kind: "music", label: kindLabels.music, words: [], typed: true },
  { kind: "audio", label: kindLabels.audio, words: [], typed: true },
  { kind: "radio", label: kindLabels.radio, words: [], typed: true },
  { kind: "live", label: kindLabels.live, words: ["streams", "stream"], typed: true },
  { source: "Radio archives", label: "Radio archives", words: ["archives", "lyl", "nts"] },
  { source: "Mixcloud", label: "Mixcloud", words: ["mc"] },
  { source: "SoundCloud", label: "SoundCloud", words: ["sc"] },
  { source: "Bandcamp", label: "Bandcamp", words: ["bc"] },
  { source: "Spotify", label: "Spotify", words: ["sp"] },
  { source: "YouTube", label: "YouTube", words: ["yt"] },
  { source: "Twitch", label: "Twitch", words: [] },
  { source: "RaiPlay", label: "RaiPlay", words: ["rai"] },
  { source: "StreamingCommunity", label: "StreamingCommunity", words: [] },
  { source: "123MoviesFree", label: "123MoviesFree", words: ["123"] },
  { source: "AnimeSaturn", label: "AnimeSaturn", words: ["anime"] },
  { source: "AnimeUnity", label: "AnimeUnity", words: [] },
  { source: "avoid radio", label: "avoid radio", words: ["avoid"] },
  { source: "Radio playlists", label: "Radio playlists", words: ["playlists"] },
  { source: "Radio directory", label: "Radio directory", words: ["directory"] },
  { source: "Shared sources", label: "Shared sources", words: ["shared"] },
];

const squash = (value: string) => searchWords(value).join("");
/** Text as search compares it: case and accents folded, so "dj ale" finds "DJ Alé". Sources get the text as typed. */
const fold = (value: string) => value.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
/** The scopes the typed text names, best first: an exact name or short form, then those it starts. Two letters at least. */
function matchScopes(text: string): Scope[] {
  const typed = squash(text);
  if (typed.length < 2) return [];
  const names = (scope: Scope) => [scope.label, ...scope.words].map(squash);
  return [
    ...scopes.filter((scope) => names(scope).includes(typed)),
    ...scopes.filter(
      (scope) =>
        !names(scope).includes(typed) && names(scope).some((name) => name.startsWith(typed)),
    ),
  ];
}
/** What Tab completes the field's text to: the best scope, when the text is all one scope's name. */
export const completeScope = (text: string): Scope | undefined => matchScopes(text)[0];

/** The row under the field: the kinds, then the sources that can answer. */
export const chipScopes = (current: SearchScope) =>
  scopes.filter((scope) =>
    scope.kind ? !scope.typed || isChosen(current, scope) : canReturn(scope.source, current.kind),
  );

export const isChosen = (current: SearchScope, scope: Scope) =>
  scope.kind ? current.kind === scope.kind : current.source === scope.source;
/**
 * Choosing a scope narrows the field: a kind keeps the source when it can return that kind, a source keeps the kind it
 * can return, so no combination comes out impossible. Choosing a chosen scope removes it.
 */
export function chooseScope(current: SearchScope, scope: Scope): SearchScope {
  if (isChosen(current, scope))
    return scope.kind
      ? { kind: undefined, source: current.source }
      : { kind: current.kind, source: "All" };
  if (scope.kind)
    return {
      kind: scope.kind,
      source: canReturn(current.source, scope.kind) ? current.source : "All",
    };
  return {
    kind: canReturn(scope.source, current.kind) ? current.kind : undefined,
    source: scope.source,
  };
}
/** Backspace in an empty field: the source goes first, then the kind. */
export const dropScope = (current: SearchScope): SearchScope =>
  current.source !== "All"
    ? { kind: current.kind, source: "All" }
    : { kind: undefined, source: "All" };
/** The field's tokens, kind first. */
export const scopeLabels = (current: SearchScope) => [
  ...(current.kind ? [kindLabels[current.kind]] : []),
  ...(current.source !== "All" ? [current.source] : []),
];
export const hasScope = (current: SearchScope) => !!current.kind || current.source !== "All";

/** A held title; `context` (its series, album or artist) matches too. */
type Titled = { title: string; source?: string; context?: string };
/**
 * The field's suggestions while typing, from what the client already holds: recent searches, and saved and played
 * titles. Never a source's search. A scope narrows them to the titles whose source it can hold.
 */
export function suggest<T extends Titled, P extends Titled>(
  text: string,
  current: SearchScope,
  held: { recents: string[]; saved: T[]; played: P[] },
  limit = 3,
) {
  const { strong } = searchRelevance(text, true);
  const typed = fold(text.trim());
  const titled = <I extends Titled>(items: I[]) =>
    items
      .filter(
        (item) =>
          strong({ title: `${item.title} ${item.context ?? ""}` }) &&
          (current.source === "All" || !item.source || item.source === current.source) &&
          (!item.source || canReturn(item.source, current.kind)),
      )
      .slice(0, limit);
  const seen = new Set<string>();
  const once = <I extends Titled>(item: I) => {
    const key = item.title.toLocaleLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  };
  return {
    recents: held.recents
      .filter((query) => fold(query.trim()) !== typed && strong({ title: query }))
      .slice(0, limit),
    saved: titled(held.saved).filter(once),
    played: titled(held.played).filter(once),
  };
}
