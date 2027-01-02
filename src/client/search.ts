import {
  isMistyped,
  searchWords as unicodeSearchWords,
} from "@avoid.quest/sources";
import { Predicate } from "effect";

import { mediaIdentity } from "../shared/providers";
import { isUnspaced } from "../shared/search-words";
import type { SearchHit } from "./sections/find/SearchOnlineResults";

const nonAscii = /[^\x00-\x7f]/u;
const nonAsciiWord = /[^a-z0-9]+/u;
function searchWords(text: string): string[] {
  if (!text) return [];
  if (nonAscii.test(text)) return unicodeSearchWords(text);
  return text.toLowerCase().split(nonAsciiWord).filter(Boolean);
}

export const askAfter = 500;
export const askFrom = 3;

const isAside = (name: string) =>
  /^(?:utm_\w+|si|t|start|feature|pp|ab_channel|index|in|ref|fbclid|gclid)$/u.test(
    name
  );
const pageKeyCache = new Map<string, string | undefined>();
const maxPageKeyCache = 2000;
function pageKey(url?: string) {
  if (!url) return;
  if (pageKeyCache.has(url)) return pageKeyCache.get(url);
  let key: string | undefined;
  try {
    const page = new URL(url);
    const host = page.hostname.replace(/^www\./u, "");
    const rawPath = page.pathname.includes("%")
      ? decodeURIComponent(page.pathname)
      : page.pathname;
    const path = rawPath.replace(/\/$/u, "");
    let query = "";
    if (page.search) {
      const video =
        /(?:^|\.)youtube\.com$/u.test(host) && page.searchParams.get("v");
      const names = video
        ? [`v=${video}`]
        : [...page.searchParams]
            .filter(([name]) => !isAside(name))
            .map((pair) => pair.join("="));
      query = names.toSorted((a, b) => Number(a > b) - Number(a < b)).join("&");
    }
    key = `${host}${path}`.toLowerCase() + (query && `?${query}`);
  } catch {
    key = undefined;
  }
  if (pageKeyCache.size >= maxPageKeyCache) pageKeyCache.clear();
  pageKeyCache.set(url, key);
  return key;
}
const identities = new WeakMap<
  Pick<SearchHit, "id" | "url" | "radio">,
  string
>();

export function identityOf(hit: Pick<SearchHit, "id" | "url" | "radio">) {
  const { id, url, radio } = hit;
  const before = identities.get(hit);
  if (before) return before;
  const identity = radio
    ? `radio:${radio.id}`
    : (url && mediaIdentity(url)) || pageKey(url) || id;
  identities.set(hit, identity);
  return identity;
}

type Named = Pick<SearchHit, "title"> &
  Partial<
    Pick<
      SearchHit,
      "source" | "meta" | "creator" | "context" | "radio" | "kind"
    >
  >;
type Words = {
  title: string[];
  artist: string[];
  all: string[];
  titleText: string;
  artistText: string;
};
const known = new WeakMap<Named, Words>();
const bylineIsArtist = (hit: Named) => !hit.kind || hit.kind === "Music";
export function wordsOf(hit: Named): Words {
  const before = known.get(hit);
  if (before) return before;
  const title = searchWords(hit.title);
  const byline = bylineIsArtist(hit)
    ? hit.meta?.split(/ · |, /u)[0]
    : undefined;
  const artist = searchWords(
    (
      hit.creator?.title ?? (byline === hit.source ? "" : (byline ?? ""))
    ).replace(/ - Topic$/u, "")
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

type Copyable = Named &
  Pick<SearchHit, "source" | "url" | "duration" | "copies" | "also" | "held">;
const sameLength = (one: number, other: number) =>
  Math.abs(one - other) <= Math.max(2, 0.01 * Math.max(one, other));
function sameRecording(kept: Copyable, hit: Copyable) {
  if (
    kept.source === hit.source ||
    Predicate.isNullish(kept.duration) ||
    Predicate.isNullish(hit.duration)
  )
    return false;
  const artist = wordsOf(kept).artistText;
  return (
    !!artist &&
    artist === wordsOf(hit).artistText &&
    sameLength(kept.duration, hit.duration)
  );
}
type Kept<T> = { hit: T; page?: string; pages: string[]; titles: string[] };

function indexOf<T>() {
  const filed = new Map<string, Kept<T>[]>();
  const under = (key: string) => filed.get(key) ?? [];
  return {
    under,
    file: (key: string, entry: Kept<T>) => {
      const entries = under(key);
      if (!entries.includes(entry)) filed.set(key, [...entries, entry]);
    },
    unfile: (key: string, entry: Kept<T>) =>
      filed.set(
        key,
        under(key).filter((other) => other !== entry)
      ),
  };
}

const withCopies = <T extends Copyable>(hit: T, copies: T[]): T => ({
  ...hit,
  also: [
    ...new Set([
      ...(hit.also ?? []),
      ...copies.flatMap((copy) => [...(copy.also ?? []), copy.source]),
    ]),
  ].filter((source) => source !== hit.source),
  copies: [
    ...(hit.copies ?? []),
    ...copies.flatMap((copy) => [
      ...(copy.copies ?? []),
      ...(copy.url ? [copy.url] : []),
    ]),
  ],
});

export function foldCopies<T extends Copyable>(hits: readonly T[]): T[] {
  const kept = new Set<Kept<T>>();
  const pages = indexOf<T>();
  const titles = indexOf<T>();
  for (const hit of hits) {
    const page = pageKey(hit.url);
    const title = wordsOf(hit).titleText;
    const copies = (hit.copies ?? []).flatMap((copy) => pageKey(copy) || []);
    const elsewhere = (key: string) =>
      pages.under(key).filter((other) => other.hit.source !== hit.source);
    const named = copies.flatMap((copy) =>
      elsewhere(copy).filter((other) => other.page === copy)
    );
    const [same, ...others] = new Set([
      ...(page ? elsewhere(page) : []),
      ...named,
      ...titles.under(title).filter((other) => sameRecording(other.hit, hit)),
    ]);
    const entry = same ?? { hit, page, pages: [], titles: [] };
    if (same) {
      const all = [same.hit, ...others.map((other) => other.hit), hit];
      const first = named.length && !same.hit.held ? hit : same.hit;
      if (first === hit) same.page = page;
      same.hit = withCopies(
        first,
        all.filter((each) => each !== first)
      );
    }
    for (const other of others) {
      kept.delete(other);
      for (const key of other.titles) titles.unfile(key, other);
      for (const key of other.pages) {
        pages.unfile(key, other);
        pages.file(key, entry);
      }
      entry.pages.push(...other.pages);
    }
    kept.add(entry);
    for (const key of page ? [...copies, page] : copies) {
      entry.pages.push(key);
      pages.file(key, entry);
    }
    entry.titles.push(title);
    titles.file(title, entry);
  }
  return Array.from(kept, ({ hit }) => hit);
}

export const answering = <Hit>(
  hits: Hit[],
  close: (hit: Hit) => boolean,
  answered: boolean
) => (answered && !hits.some(close) ? () => true : close);

const wordsIn = (title: Named | string) =>
  typeof title === "string" ? searchWords(title) : wordsOf(title).title;

type Compare = (part: string, word: string, index: number) => boolean;
function answers(
  words: string[],
  matches: Compare,
  equals: Compare = (part, word) => part === word
) {
  const isIn = (parts: string[], word: string, index: number) =>
    parts.some((part) => matches(part, word, index));
  const readsFrom = (start: number, parts: string[], compare = matches) =>
    parts.every((part, at) =>
      compare(part, words[start + at] ?? "", start + at)
    );
  const reads = (parts: string[], compare = matches) =>
    parts.length === words.length && readsFrom(0, parts, compare);
  const strength = (hit: Named | string) => {
    const title = wordsIn(hit);
    if (!words.length) return 0;
    if (reads(title, equals)) return 3;
    const found = words.filter((word, at) => isIn(title, word, at)).length;
    return found === words.length ? 2 : Math.min(found, 1);
  };
  const isBoth = (one: string[], other: string[]) =>
    readsFrom(0, one) && readsFrom(one.length, other);
  const credited = (hit: Named) => {
    const { title, artist } = wordsOf(hit);
    if (!artist.length || !title.length || words.length <= title.length)
      return false;
    if (
      artist.length + title.length === words.length &&
      (isBoth(artist, title) || isBoth(title, artist))
    )
      return true;
    if (!artist.every((word) => words.includes(word))) return false;
    const rest = [...words.entries()].filter(
      ([, word]) => !artist.includes(word)
    );
    return (
      rest.length === title.length &&
      rest.every(([index, word], at) => matches(title[at] ?? "", word, index))
    );
  };
  const by = (hit: Named) => reads(wordsOf(hit).artist);
  const close = (hit: Named) => {
    const { titleText, all } = wordsOf(hit);
    return (
      (hit.kind === "Radio" &&
        words.every((word) => titleText.includes(word))) ||
      words.every((word, at) => isIn(all, word, at))
    );
  };
  return {
    isName: (title: Named | string) => reads(wordsIn(title)),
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

export function searchRelevance(query: string, typing = false) {
  const words = searchWords(query);
  const open = typing && !/\s$/u.test(query);
  const lastWord = words.at(-1);
  const isOpenWord = words.map((word) => open && word === lastWord);
  const wordUnspaced = words.map(isUnspaced);
  const wordCanMistype = words.map((word) => isMistyped(word, word));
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
          matches(part, word, index) ||
          (!!wordCanMistype[index] && isMistyped(word, part)),
        (part, word, index) =>
          part === word || (!!wordCanMistype[index] && isMistyped(word, part))
      )
    : undefined;
  return {
    close: (hit: Named) =>
      exact.close(hit) || (!!mistyped && mistyped.close(hit)),
    strong: (hit: Named) => exact.strength(hit) >= 2,
    isNearly: (title: Named | string) => (mistyped ?? exact).isName(title),
    strength: (title: Named | string) => exact.strength(title),
    credited: exact.credited,
    by: exact.by,
    match: (hit: Named) =>
      exact.match(hit) || (mistyped ? mistyped.match(hit) / 10 : 0),
  };
}
