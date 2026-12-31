import { linkTarget, mediaIdentity, providerForUrl } from "../shared/providers";
import { searchWords } from "@avoid.quest/sources";
import { isInside, isMistyped } from "../shared/search-words";
import type { SearchHit } from "./sections/find/SearchOnlineResults";

/**
 * While somebody types, the sources are asked once they pause this long (ms), and from this many letters: people who type
 * slowly take a third of a second a letter, and every pause asks some fifteen sources.
 */
export const askAfter = 500;
export const askFrom = 3;

// What an address carries beyond the page it names: where it was shared from, and where in it to start.
const isAside = (name: string) =>
  /^(?:utm_\w+|si|t|start|feature|pp|ab_channel|index|in|ref|fbclid|gclid)$/.test(name);
/**
 * A page's address as copies name it: host without www, path decoded, no trailing slash. What follows the "?" stays, but
 * for what is known not to matter, as it can be all that names a page: a playlist, a station's shows of one style. A
 * video goes by its `v` alone, whatever list it was opened from.
 */
function pageKey(url?: string) {
  if (!url) return;
  try {
    const page = new URL(url);
    const host = page.hostname.replace(/^www\./, "");
    const path = decodeURIComponent(page.pathname).replace(/\/$/, "");
    const video = /(?:^|\.)youtube\.com$/.test(host) && page.searchParams.get("v");
    const names = video
      ? [["v", video]]
      : [...page.searchParams].filter(([name]) => !isAside(name)).toSorted();
    const query = names.map((pair) => pair.join("=")).join("&");
    return `${host}${path}`.toLowerCase() + (query && `?${query}`);
  } catch {
    return;
  }
}

/**
 * What a hit is, wherever it was found: a station by its id, a film or an episode by its own (whose address can change
 * its site, its name and its language, and tells episodes apart only after the "?"), anything else by its page.
 */
export function identityOf(hit: Pick<SearchHit, "id" | "url" | "radio">) {
  const { id, url, radio } = hit;
  const before = identities.get(hit);
  if (before) return before;
  const identity = radio ? `radio:${radio.id}` : (url && mediaIdentity(url)) || pageKey(url) || id;
  identities.set(hit, identity);
  return identity;
}
// Every answer looks at all of them again.
const identities = new WeakMap<Pick<SearchHit, "id" | "url" | "radio">, string>();

type Named = Pick<SearchHit, "title"> &
  Partial<Pick<SearchHit, "source" | "meta" | "creator" | "context" | "radio" | "kind">>;
type Words = { title: string[]; artist: string[]; all: string[] };
// A hit is compared with every query typed and every other hit, and never changes.
const known = new WeakMap<Named, Words>();
// Elsewhere a byline starts with a year ("1995 · HD") or a programme.
const bylineIsArtist = (hit: Named) => !hit.kind || hit.kind === "Music";
/** A hit's words: its title's, its artist's (its creator, else its byline's first name) and all that describes it. */
export function wordsOf(hit: Named): Words {
  const before = known.get(hit);
  if (before) return before;
  const byline = bylineIsArtist(hit) ? hit.meta?.split(/ · |, /)[0] : undefined;
  // YouTube names a release's channel "Khruangbin - Topic".
  const artist = searchWords(
    (hit.creator?.title ?? (byline === hit.source ? "" : (byline ?? ""))).replace(/ - Topic$/, ""),
  );
  const words = {
    title: searchWords(hit.title),
    artist,
    all: searchWords(
      [
        hit.title,
        hit.meta,
        hit.creator?.title,
        hit.context?.title,
        hit.radio?.host,
        hit.radio?.group,
        ...(hit.radio?.tags ?? []),
        ...(hit.radio?.categories ?? []),
      ].join(" "),
    ),
  };
  known.set(hit, words);
  return words;
}

type Copyable = Named & Pick<SearchHit, "source" | "url" | "duration" | "copies" | "also" | "held">;
// Uploads of one recording agree to a tenth of a second between catalogues; an hour's mix loses some silence at its ends.
const sameLength = (one: number, other: number) =>
  Math.abs(one - other) <= Math.max(2, 0.01 * Math.max(one, other));
/** Certain, or two rows: another source's hit of the same title, artist and length. */
function sameRecording(kept: Copyable, hit: Copyable) {
  if (kept.source === hit.source || kept.duration == null || hit.duration == null) return false;
  const [artist, other] = [wordsOf(kept).artist.join(" "), wordsOf(hit).artist.join(" ")];
  return !!artist && artist === other && sameLength(kept.duration, hit.duration);
}
/**
 * The same recording from several sources shows once, with the other sources in `also`: a radio episode and its Mixcloud
 * and SoundCloud uploads are one hit, the episode "also on Mixcloud and SoundCloud". The one that names the others as
 * its copies (the station's own) stands for them, else the one that came first.
 */
export function foldCopies<T extends Copyable>(hits: readonly T[]): T[] {
  type Kept = { hit: T; pages: string[] };
  const kept = new Set<Kept>();
  // Where each address and title is kept, so a hit is held only against those that can be its copies.
  const byPage = new Map<string, Set<Kept>>(),
    byTitle = new Map<string, Set<Kept>>();
  const file = (index: Map<string, Set<Kept>>, key: string, entry: Kept) => {
    const entries = index.get(key) ?? new Set();
    index.set(key, entries.add(entry));
  };
  for (const hit of hits) {
    const page = pageKey(hit.url),
      copies = (hit.copies ?? []).flatMap((copy) => pageKey(copy) ?? []),
      title = wordsOf(hit).title.join(" ");
    const named = [...(page ? (byPage.get(page) ?? []) : [])].filter(
        (entry) => entry.hit.source !== hit.source,
      ),
      naming = copies.flatMap((copy) =>
        [...(byPage.get(copy) ?? [])].filter(
          (entry) => entry.hit.source !== hit.source && pageKey(entry.hit.url) === copy,
        ),
      ),
      alike = [...(byTitle.get(title) ?? [])].filter((entry) => sameRecording(entry.hit, hit));
    const [entry, ...others] = new Set([...named, ...naming, ...alike]);
    const target = entry ?? { hit, pages: [] };
    if (entry) {
      const all = [entry.hit, ...others.map((other) => other.hit), hit];
      // What the house has stands for every copy.
      const first = naming.length && !entry.hit.held ? hit : entry.hit;
      const folded = all.filter((each) => each !== first);
      entry.hit = {
        ...first,
        also: [
          ...new Set([
            ...(first.also ?? []),
            ...folded.flatMap((copy) => [...(copy.also ?? []), copy.source]),
          ]),
        ].filter((source) => source !== first.source),
        copies: [
          ...(first.copies ?? []),
          ...folded.flatMap((copy) => [...(copy.copies ?? []), ...(copy.url ? [copy.url] : [])]),
        ],
      };
      for (const other of others) {
        kept.delete(other);
        for (const key of other.pages) {
          byPage.get(key)?.delete(other);
          file(byPage, key, entry);
        }
        for (const entries of byTitle.values()) entries.delete(other);
      }
      entry.pages.push(...others.flatMap((other) => other.pages));
    }
    kept.add(target);
    for (const key of [...copies, ...(page ? [page] : [])]) {
      target.pages.push(key);
      file(byPage, key, target);
    }
    file(byTitle, title, target);
  }
  return [...kept].map((entry) => entry.hit);
}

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
  const params =
    typeof search === "string"
      ? new URLSearchParams(search)
      : new URLSearchParams(
          Object.entries(search).flatMap(([key, value]) =>
            value === undefined
              ? []
              : ([[key, Array.isArray(value) ? (value[0] ?? "") : value]] as [string, string][]),
          ),
        );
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

/**
 * Whether a hit counts as an answer to the query, among all that came back: it mentions its every word (`close`), or no
 * hit does and every source has `answered`, so that what they did find shows rather than nothing.
 */
export const answering = <Hit>(hits: Hit[], close: (hit: Hit) => boolean, answered: boolean) =>
  answered && !hits.some(close) ? () => true : close;

/**
 * How hits answer a query. A word matches a whole word of the hit, folded; while `typing`, the last word may be the start
 * of one until a space finishes it, so "dj al" already finds DJ Alé and "dj ale " or a submitted "dj ale" doesn't find
 * DJ Alex. A word of a script without spaces may be anywhere in one: "掘" finds Diggin掘. A station's name is the
 * exception (`close`): a word may be any part of it, as in Radio's own filter.
 */
export function searchRelevance(query: string, typing = false) {
  const words = searchWords(query);
  const open = typing && !/\s$/.test(query);
  const matches = (part: string, word: string) =>
    part === word ||
    (open && word === words.at(-1) && part.startsWith(word)) ||
    isInside(word, part);
  const exact = answers(words, matches),
    mistyped = answers(
      words,
      (part, word) => matches(part, word) || isMistyped(word, part),
      (part, word) => part === word || isMistyped(word, part),
    );
  return {
    /**
     * Whether every word of the query is in the hit's title, artist, album, show or station details, one of them perhaps
     * mistyped. A station's name may hold them anywhere in a word ("Northw" finds Northwind), as Radio's own filter
     * finds it.
     */
    close: (hit: Named) => exact.close(hit) || mistyped.close(hit),
    strong: (hit: Named) => exact.strength(hit) >= 2,
    /** Whether a title is the query, or could be: with a letter wrong, or its last word not typed to the end. */
    isNearly: (title: string) => mistyped.isName(title),
    /** How well a title answers the query: 3 when it is the query, 2 when it has every word, 1 when it has some. */
    strength: (title: string) => exact.strength({ title }),
    /**
     * Whether the query is the hit's artist and its whole title, in either order ("miles davis kind of blue", "the band
     * the weight").
     */
    credited: exact.credited,
    /** Whether the query is the hit's artist. */
    by: exact.by,
    /**
     * How well a hit answers the query: 4 for its artist and title, 3 for either alone, 2 for every word in its title, 1
     * for every word somewhere, a tenth of that when a word is mistyped, and 0 when a word is missing.
     */
    match: (hit: Named) => exact.match(hit) || mistyped.match(hit) / 10,
  };
}

type Compare = (part: string, word: string) => boolean;
function answers(
  words: string[],
  matches: Compare,
  /** The same whole word: never the start of one. */
  equals: Compare = (part, word) => part === word,
) {
  const has = (parts: string[], word: string) => parts.some((part) => matches(part, word));
  const strength = (hit: Named) => {
    if (!words.length) return 0;
    const { title } = wordsOf(hit);
    if (
      title.length === words.length &&
      title.every((part, index) => equals(part, words[index] ?? ""))
    )
      return 3;
    const found = words.filter((word) => has(title, word)).length;
    return found === words.length ? 2 : found ? 1 : 0;
  };
  const reads = (parts: string[]) =>
    parts.length === words.length &&
    parts.every((part, index) => matches(part, words[index] ?? ""));
  const credited = (hit: Named) => {
    const { title, artist } = wordsOf(hit);
    if (!artist.length || !title.length) return false;
    // Or the artist's words anywhere ("davis miles kind of blue"), the rest the whole title in order.
    const rest = words.filter((word) => !artist.includes(word));
    const around =
      artist.every((part) => words.includes(part)) &&
      rest.length === title.length &&
      rest.every((word, index) => matches(title[index] ?? "", word));
    return reads([...artist, ...title]) || reads([...title, ...artist]) || around;
  };
  const by = (hit: Named) => reads(wordsOf(hit).artist);
  const close = (hit: Named) =>
    !words.length ||
    (hit.kind === "Radio" && words.every((word) => wordsOf(hit).title.join(" ").includes(word))) ||
    words.every((word) => has(wordsOf(hit).all, word));
  return {
    isName: (title: string) => reads(searchWords(title)),
    strength,
    credited,
    by,
    close,
    match: (hit: Named) => {
      if (credited(hit)) return 4;
      const title = strength(hit);
      if (title === 3 || by(hit)) return 3;
      return title === 2 ? 2 : close(hit) ? 1 : 0;
    },
  };
}
