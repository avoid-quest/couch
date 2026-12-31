import { mediaIdentity } from "../shared/providers";
import { searchWords as unicodeSearchWords } from "@avoid.quest/sources";
import { hasDigit, isMistyped, isUnspaced } from "../shared/search-words";
import type { SearchHit } from "./sections/find/SearchOnlineResults";

const nonAscii = /[^\x00-\x7f]/;
const nonAsciiWord = /[^a-z0-9]+/;
// Pure ASCII has no combining marks or Unicode decomposition, so skipping NFD normalization gives identical tokens faster.
function searchWords(text: string): string[] {
  if (!text) return [];
  if (nonAscii.test(text)) return unicodeSearchWords(text);
  return text.toLowerCase().split(nonAsciiWord).filter(Boolean);
}
export {
  canReturn,
  houseSource,
  linkOf,
  resultKinds,
  searchLocation,
  typedRow,
  type ResultKind,
  type SearchKind,
  type SearchRouteState,
} from "./search-route";

/**
 * While somebody types, the sources are asked once they pause this long (ms), and from this many letters: people who type
 * slowly take a third of a second a letter, and every pause asks some fifteen sources.
 */
export const askAfter = 500;
export const askFrom = 3;

// What an address carries beyond the page it names: where it was shared from, and where in it to start.
const isAside = (name: string) =>
  /^(?:utm_\w+|si|t|start|feature|pp|ab_channel|index|in|ref|fbclid|gclid)$/.test(name);
// Every source answer re-folds all hits, so parsing the same addresses repeatedly showed up in search profiles.
const pageKeyCache = new Map<string, string | undefined>();
const maxPageKeyCache = 2000;
/**
 * A page's address as copies name it: host without www, path decoded, no trailing slash. What follows the "?" stays, but
 * for what is known not to matter, as it can be all that names a page: a playlist, a station's shows of one style. A
 * video goes by its `v` alone, whatever list it was opened from.
 */
function pageKey(url?: string) {
  if (!url) return;
  if (pageKeyCache.has(url)) return pageKeyCache.get(url);
  let key: string | undefined;
  try {
    const page = new URL(url);
    const host = page.hostname.replace(/^www\./, "");
    const rawPath = page.pathname.includes("%") ? decodeURIComponent(page.pathname) : page.pathname;
    const path = rawPath.replace(/\/$/, "");
    let query = "";
    if (page.search) {
      const video = /(?:^|\.)youtube\.com$/.test(host) && page.searchParams.get("v");
      const names = video
        ? [["v", video]]
        : [...page.searchParams].filter(([name]) => !isAside(name)).toSorted();
      query = names.map((pair) => pair.join("=")).join("&");
    }
    key = `${host}${path}`.toLowerCase() + (query && `?${query}`);
  } catch {
    key = undefined;
  }
  if (pageKeyCache.size >= maxPageKeyCache) pageKeyCache.clear();
  pageKeyCache.set(url, key);
  return key;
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
type Words = {
  title: string[];
  artist: string[];
  all: string[];
  titleText: string;
  artistText: string;
};
// A hit is compared with every query typed and every other hit, and never changes.
const known = new WeakMap<Named, Words>();
// Elsewhere a byline starts with a year ("1995 · HD") or a programme.
const bylineIsArtist = (hit: Named) => !hit.kind || hit.kind === "Music";
/** A hit's words: its title's, its artist's (its creator, else its byline's first name) and all that describes it. */
export function wordsOf(hit: Named): Words {
  const before = known.get(hit);
  if (before) return before;
  const title = searchWords(hit.title);
  const byline = bylineIsArtist(hit) ? hit.meta?.split(/ · |, /)[0] : undefined;
  // YouTube names a release's channel "Khruangbin - Topic".
  const artist = searchWords(
    (hit.creator?.title ?? (byline === hit.source ? "" : (byline ?? ""))).replace(/ - Topic$/, ""),
  );
  const rest = [
    hit.meta,
    hit.creator?.title,
    hit.context?.title,
    hit.radio?.host,
    hit.radio?.group,
    ...(hit.radio?.tags ?? []),
    ...(hit.radio?.categories ?? []),
  ]
    .filter(Boolean)
    .join(" ");
  const words: Words = {
    title,
    artist,
    all: rest ? [...title, ...searchWords(rest)] : title,
    titleText: title.join(" "),
    artistText: artist.join(" "),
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
  const artist = wordsOf(kept).artistText;
  return !!artist && artist === wordsOf(hit).artistText && sameLength(kept.duration, hit.duration);
}
/**
 * The same recording from several sources shows once, with the other sources in `also`: a radio episode and its Mixcloud
 * and SoundCloud uploads are one hit, the episode "also on Mixcloud and SoundCloud". The one that names the others as
 * its copies (the station's own) stands for them, else the one that came first.
 */
export function foldCopies<T extends Copyable>(hits: readonly T[]): T[] {
  type Kept = { hit: T; page?: string; pages: string[]; titles: string[] };
  const kept = new Set<Kept>();
  // Where each address and title is kept, so a hit is held only against those that can be its copies.
  const byPage = new Map<string, Kept[]>(),
    byTitle = new Map<string, Kept[]>();
  const file = (index: Map<string, Kept[]>, key: string, entry: Kept) => {
    const entries = index.get(key);
    if (!entries) index.set(key, [entry]);
    else if (!entries.includes(entry)) entries.push(entry);
  };
  const unfile = (index: Map<string, Kept[]>, key: string, entry: Kept) => {
    const entries = index.get(key);
    if (!entries) return;
    const at = entries.indexOf(entry);
    if (at >= 0) entries.splice(at, 1);
  };
  for (const hit of hits) {
    const page = pageKey(hit.url);
    const title = wordsOf(hit).titleText;
    let copies: string[] | undefined;
    if (hit.copies?.length) {
      copies = [];
      for (const copy of hit.copies) {
        const key = pageKey(copy);
        if (key) copies.push(key);
      }
    }
    let matched: Kept[] | undefined;
    let hasNaming = false;
    const addMatch = (candidate: Kept) => {
      if (!matched) matched = [candidate];
      else if (!matched.includes(candidate)) matched.push(candidate);
    };
    if (page) {
      const pageBucket = byPage.get(page);
      if (pageBucket) {
        for (const candidate of pageBucket) {
          if (candidate.hit.source !== hit.source) addMatch(candidate);
        }
      }
    }
    if (copies?.length) {
      for (const copy of copies) {
        const copyBucket = byPage.get(copy);
        if (!copyBucket) continue;
        for (const candidate of copyBucket) {
          if (candidate.hit.source !== hit.source && candidate.page === copy) {
            hasNaming = true;
            addMatch(candidate);
          }
        }
      }
    }
    const titleBucket = byTitle.get(title);
    if (titleBucket) {
      for (const candidate of titleBucket) {
        if (sameRecording(candidate.hit, hit)) addMatch(candidate);
      }
    }
    const entry = matched?.[0];
    const target = entry ?? { hit, page, pages: [], titles: [] };
    if (entry && matched) {
      const others = matched.slice(1);
      const all = [entry.hit, ...others.map((other) => other.hit), hit];
      // What the house has stands for every copy.
      const first = hasNaming && !entry.hit.held ? hit : entry.hit;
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
      if (first === hit) entry.page = page;
      for (const other of others) {
        kept.delete(other);
        for (const key of other.pages) {
          unfile(byPage, key, other);
          file(byPage, key, entry);
        }
        for (const key of other.titles) unfile(byTitle, key, other);
        entry.pages.push(...other.pages);
      }
    }
    kept.add(target);
    if (copies) {
      for (const key of copies) {
        target.pages.push(key);
        file(byPage, key, target);
      }
    }
    if (page) {
      target.pages.push(page);
      file(byPage, page, target);
    }
    target.titles.push(title);
    file(byTitle, title, target);
  }
  const result: T[] = [];
  for (const entry of kept) result.push(entry.hit);
  return result;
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
  const lastWord = words.at(-1);
  const isOpenWord = words.map((word) => open && word === lastWord);
  const wordUnspaced = words.map(isUnspaced);
  const wordCanMistype = words.map((word) => word.length >= 4 && !hasDigit(word));
  const canMistype = wordCanMistype.some(Boolean);
  const matches = (part: string, word: string, index: number) =>
    part === word ||
    (!!isOpenWord[index] && part.startsWith(word)) ||
    (!!wordUnspaced[index] && part.includes(word));
  const exact = answers(words, matches);
  const mistyped = canMistype
    ? answers(
        words,
        (part, word, index) =>
          matches(part, word, index) || (!!wordCanMistype[index] && isMistyped(word, part)),
        (part, word, index) => part === word || (!!wordCanMistype[index] && isMistyped(word, part)),
      )
    : undefined;
  return {
    /**
     * Whether every word of the query is in the hit's title, artist, album, show or station details, one of them perhaps
     * mistyped. A station's name may hold them anywhere in a word ("Northw" finds Northwind), as Radio's own filter
     * finds it.
     */
    close: (hit: Named) => exact.close(hit) || (!!mistyped && mistyped.close(hit)),
    strong: (hit: Named) => exact.strength(hit) >= 2,
    /** Whether a title is the query, or could be: with a letter wrong, or its last word not typed to the end. */
    isNearly: (title: Named | string) => (mistyped ?? exact).isName(title),
    /** How well a title answers the query: 3 when it is the query, 2 when it has every word, 1 when it has some. */
    strength: (title: Named | string) => exact.strength(title),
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
    match: (hit: Named) => exact.match(hit) || (mistyped ? mistyped.match(hit) / 10 : 0),
  };
}

type Compare = (part: string, word: string, index: number) => boolean;
function answers(
  words: string[],
  matches: Compare,
  /** The same whole word: never the start of one. */
  equals: Compare = (part, word) => part === word,
) {
  const has = (parts: string[], word: string, index: number) => {
    for (let i = 0; i < parts.length; i++) {
      if (matches(parts[i] ?? "", word, index)) return true;
    }
    return false;
  };
  const titleStrength = (title: string[]) => {
    if (!words.length) return 0;
    if (title.length === words.length) {
      let allEqual = true;
      for (let i = 0; i < words.length; i++) {
        if (!equals(title[i] ?? "", words[i] ?? "", i)) {
          allEqual = false;
          break;
        }
      }
      if (allEqual) return 3;
    }
    let found = 0;
    for (let i = 0; i < words.length; i++) {
      if (has(title, words[i] ?? "", i)) found++;
    }
    return found === words.length ? 2 : found ? 1 : 0;
  };
  const strength = (hit: Named | string) =>
    titleStrength(typeof hit === "string" ? searchWords(hit) : wordsOf(hit).title);
  const reads = (parts: string[]) => {
    if (parts.length !== words.length) return false;
    for (let i = 0; i < words.length; i++) {
      if (!matches(parts[i] ?? "", words[i] ?? "", i)) return false;
    }
    return true;
  };
  const credited = (hit: Named) => {
    const { title, artist } = wordsOf(hit);
    const aLen = artist.length;
    const tLen = title.length;
    if (!aLen || !tLen || words.length <= tLen) return false;
    if (aLen + tLen === words.length) {
      let artistFirst = true;
      for (let i = 0; i < aLen; i++) {
        if (!matches(artist[i] ?? "", words[i] ?? "", i)) {
          artistFirst = false;
          break;
        }
      }
      if (artistFirst) {
        for (let i = 0; i < tLen; i++) {
          if (!matches(title[i] ?? "", words[aLen + i] ?? "", aLen + i)) {
            artistFirst = false;
            break;
          }
        }
        if (artistFirst) return true;
      }
      let titleFirst = true;
      for (let i = 0; i < tLen; i++) {
        if (!matches(title[i] ?? "", words[i] ?? "", i)) {
          titleFirst = false;
          break;
        }
      }
      if (titleFirst) {
        for (let i = 0; i < aLen; i++) {
          if (!matches(artist[i] ?? "", words[tLen + i] ?? "", tLen + i)) {
            titleFirst = false;
            break;
          }
        }
        if (titleFirst) return true;
      }
    }
    // Or the artist's words anywhere ("davis miles kind of blue"), the rest the whole title in order.
    for (let i = 0; i < aLen; i++) {
      if (!words.includes(artist[i] ?? "")) return false;
    }
    let restIndex = 0;
    for (let i = 0; i < words.length; i++) {
      const word = words[i] ?? "";
      if (artist.includes(word)) continue;
      if (restIndex >= tLen || !matches(title[restIndex] ?? "", word, i)) return false;
      restIndex++;
    }
    return restIndex === tLen;
  };
  const by = (hit: Named) => reads(wordsOf(hit).artist);
  const close = (hit: Named) => {
    if (!words.length) return true;
    const hitWords = wordsOf(hit);
    if (hit.kind === "Radio") {
      let inTitle = true;
      for (let i = 0; i < words.length; i++) {
        if (!hitWords.titleText.includes(words[i] ?? "")) {
          inTitle = false;
          break;
        }
      }
      if (inTitle) return true;
    }
    for (let i = 0; i < words.length; i++) {
      if (!has(hitWords.all, words[i] ?? "", i)) return false;
    }
    return true;
  };
  return {
    isName: (title: Named | string) =>
      reads(typeof title === "string" ? searchWords(title) : wordsOf(title).title),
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
