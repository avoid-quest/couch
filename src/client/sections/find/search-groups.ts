import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { namesItsSong } from "@avoid.quest/sources";
import { answering, foldCopies, identityOf, searchRelevance, wordsOf } from "../../search";
import {
  canReturn,
  houseSource,
  resultKinds,
  type ResultKind,
  type SearchKind,
} from "../../search-route";
import type { MenuAction } from "@/components/RowMenu";
import type { SearchScope } from "../../search-scope";
import { providerForUrl } from "../../../shared/providers";
import { catalogues, collectionName } from "./search-hits";
import type { SearchHit, SearchResultSummary } from "./SearchOnlineResults";

/** Sources in the order they lead among equals. */
export const sourceOrder = [
  "Shared sources",
  "YouTube",
  "Bandcamp",
  "SoundCloud",
  "Radio archives",
  "Mixcloud",
  "Spotify",
  "Twitch",
  "RaiPlay",
  "Live TV",
  "avoid radio",
  "Radio playlists",
  "Radio directory",
  "StreamingCommunity",
  "123MoviesFree",
  "AnimeSaturn",
  "AnimeUnity",
];
const sourcePlace = new Map(sourceOrder.map((source, index) => [source, index]));
const placeOf = (hit: SearchHit) => sourcePlace.get(hit.source) ?? -1;

/** What the house shares now, and what it has, stand before the kinds. */
export type GroupId = "shared" | "house" | ResultKind;
const groupIds: readonly GroupId[] = ["shared", "house", ...resultKinds];
export const groupLabels: Record<GroupId, string> = {
  shared: "Shared",
  house: houseSource,
  songs: "Songs",
  albums: "Albums and playlists",
  films: "Films and series",
  videos: "Videos",
  mixes: "Mixes",
  stations: "Stations",
  channels: "Channels and artists",
};
/** `room`: how many of its rows can show without pushing down what one already sees below them. */
export type Group = { id: GroupId; hits: SearchHit[]; room?: number };

// What searchRelevance's `match` gives a hit whose whole title or artist is the query.
const named = 3;
const isPlaylist = (hit: SearchHit) =>
  !hit.held && ["List", "playlist"].includes(collectionName(hit) ?? "");
const isOffline = (hit: SearchHit) => hit.collection === "Channel" && hit.live === false;
const isSong = (hit: SearchHit) =>
  // Bandcamp's search and an identified song give no length; what they call a track is one.
  ["Bandcamp", ""].includes(hit.source) ||
  namesItsSong({
    source: providerForUrl(hit.url ?? ""),
    creator: hit.creator && { name: hit.creator.title },
    durationSec: hit.duration ?? undefined,
    live: hit.live,
  });
// A hit never changes its kind, and every answer sorts all of them again.
const known = new WeakMap<SearchHit, GroupId>();
function groupOf(hit: SearchHit): GroupId {
  const group = known.get(hit) ?? sortedUnder(hit);
  known.set(hit, group);
  return group;
}
function sortedUnder(hit: SearchHit): GroupId {
  if (hit.source === "Shared sources") return "shared";
  if (hit.collection === "Channel" || hit.source === "Twitch" || collectionName(hit) === "artist")
    return "channels";
  if (hit.kind === "Radio" || hit.channel || (hit.source === "RaiPlay" && hit.live))
    return "stations";
  if (catalogues.includes(hit.source) || (hit.source === "RaiPlay" && hit.collection))
    return "films";
  if (["Mixcloud", "Radio archives"].includes(hit.source)) return "mixes";
  if (hit.kind === "Music" && hit.collection) return "albums";
  if (!hit.collection && isSong(hit)) return "songs";
  return hit.kind === "Music" ? "mixes" : "videos";
}
function isOfKind(hit: SearchHit, kind?: SearchKind) {
  switch (kind) {
    case undefined:
      return true;
    case "music":
      return hit.kind === "Music";
    case "audio":
      return canReturn(hit.source, "audio");
    case "radio":
      return hit.kind === "Radio";
    case "live":
      return hit.kind === "Stream";
    default:
      return groupOf(hit) === kind;
  }
}

const everySource = "All";
/** A hit's own verbs, then what another of the same page adds; its page is one of them already. */
function withVerbs(own: MenuAction[], more: MenuAction[]) {
  const said = new Set([...own.map((action) => action.label), "Open", "Play", "Play all"]);
  return [...own, ...more.filter((action) => !said.has(action.label))];
}
// Reuse merged house hits across source answers so WeakMap caches and memoized result rows stay warm.
const mergedHeldCache = new WeakMap<SearchHit, WeakMap<SearchHit, SearchHit>>();
function mergeHeld(held: SearchHit, hit: SearchHit): SearchHit {
  let bySource = mergedHeldCache.get(held);
  const cached = bySource?.get(hit);
  if (cached) return cached;
  const merged: SearchHit = {
    ...held,
    duration: held.duration ?? hit.duration,
    actions: withVerbs(held.actions, hit.actions),
  };
  if (!bySource) {
    bySource = new WeakMap();
    mergedHeldCache.set(held, bySource);
  }
  bySource.set(hit, merged);
  return merged;
}

/**
 * One search's hits as the page and the palette both show them: each recording once, under its kind, and within a kind
 * by how well they answer; among equals each source's best first, then each one's second. What the `house` has comes
 * first, together unless a kind is chosen. `shown` keep their places at the head of their group. `loose` are the hits that
 * miss a word of the query.
 */
export function groupHits(
  summaries: Record<string, SearchResultSummary>,
  { query, scope, typing = false }: { query: string; scope: SearchScope; typing?: boolean },
  house: SearchHit[] = [],
  shown: readonly string[] = [],
  answered = false,
): { groups: Group[]; loose: SearchHit[] } {
  const { match, credited } = searchRelevance(query, typing);
  const places = new Map(shown.map((id, index) => [id, index]));
  const scores = new Map<SearchHit, number>();
  const onlineSources: SearchHit[][] = [];
  let hasOnline = false;
  for (const source of sourceOrder) {
    if (scope.source !== everySource && scope.source !== source) continue;
    const hits = summaries[source]?.hits;
    if (hits?.length) {
      hasOnline = true;
      onlineSources.push(hits);
    }
  }
  const ownHits: SearchHit[] = [];
  const online: SearchHit[][] = [];
  if (hasOnline) {
    // A page the house has is its own hit, which gains what only its source knows (its length, Hide, Add to Home).
    const own = new Map<string, SearchHit>();
    for (const hit of house) {
      if (
        scope.source !== everySource &&
        scope.source !== houseSource &&
        scope.source !== hit.source
      )
        continue;
      // Its own search would only lead back to it.
      if (hit.identified && credited(hit)) continue;
      own.set(identityOf(hit), hit);
    }
    for (const hits of onlineSources) {
      const kept: SearchHit[] = [];
      for (const hit of hits) {
        const identity = identityOf(hit);
        const held = own.get(identity);
        if (!held) {
          kept.push(hit);
          continue;
        }
        own.set(identity, mergeHeld(held, hit));
      }
      if (kept.length) online.push(kept);
    }
    for (const hit of own.values()) {
      if (!isOfKind(hit, scope.kind)) continue;
      const raw = match(hit);
      // House hits that miss a word and aren't already shown are dropped at the end and never appear in loose.
      if (raw === 0 && !places.has(hit.id)) continue;
      scores.set(hit, raw);
      ownHits.push(hit);
    }
  } else {
    const own = new Map<string, SearchHit>();
    for (const hit of house) {
      if (
        scope.source !== everySource &&
        scope.source !== houseSource &&
        scope.source !== hit.source
      )
        continue;
      if (hit.identified && credited(hit)) continue;
      if (!isOfKind(hit, scope.kind)) continue;
      const raw = match(hit);
      if (raw === 0 && !places.has(hit.id)) continue;
      scores.set(hit, raw);
      own.set(identityOf(hit), hit);
    }
    for (const hit of own.values()) ownHits.push(hit);
  }
  const ranked = [ownHits, ...online].flatMap((hits) => {
    const counts = new Map<string, number>();
    const list: { hit: SearchHit; nth: number; strength: number; place: number }[] = [];
    for (const hit of hits) {
      if (!hit.held && !isOfKind(hit, scope.kind)) continue;
      const raw = scores.get(hit) ?? match(hit);
      scores.set(hit, raw);
      // Anybody can give a playlist the name of an artist, so it follows what is theirs.
      const strength = isPlaylist(hit) ? Math.min(1, raw) : raw;
      const equals = `${groupOf(hit)} ${strength}`,
        nth = counts.get(equals) ?? 0;
      counts.set(equals, nth + 1);
      list.push({ hit, nth, strength, place: places.get(hit.id) ?? Infinity });
    }
    return list;
  });
  ranked.sort(
    (a, b) =>
      Number(!!b.hit.held) - Number(!!a.hit.held) ||
      (a.place === b.place ? 0 : a.place - b.place) ||
      b.strength - a.strength ||
      a.nth - b.nth ||
      placeOf(a.hit) - placeOf(b.hit),
  );
  const found = foldCopies(ranked.map(({ hit }) => hit));
  // Where some hits have every word as typed, one with a word mistyped has to be named so: "blender" means no Fender
  // Bender, and "kruangbin" means the band, whoever else is called that.
  const isTyped = ranked.some(({ strength }) => strength >= 1);
  const enough = (hit: SearchHit) => {
    if (!isTyped) return 0.1;
    // Every name one letter away is somebody's channel.
    return isOffline(hit) ? 1 : named / 10;
  };
  const isClose = (hit: SearchHit) =>
    places.has(hit.id) || (scores.get(hit) ?? match(hit)) >= enough(hit);
  const isAnswer = answering(found, isClose, answered);
  // What the house has and doesn't answer is no result at all.
  const answers = found.filter((hit) => (hit.held ? isClose(hit) : isAnswer(hit)));
  const standsUnder = (hit: SearchHit) => (hit.held && !scope.kind ? "house" : groupOf(hit));
  const under = new Map<GroupId, SearchHit[]>(groupIds.map((id) => [id, []]));
  for (const hit of answers) under.get(standsUnder(hit))?.push(hit);
  return {
    groups: Array.from(under, ([id, hits]) => ({ id, hits })),
    loose: found.filter((hit) => !hit.held && !isAnswer(hit)),
  };
}

/**
 * How strongly a hit leads a search among equals, 0 when it can't. The searched artist's own item leads any title match by
 * someone else, and a live stream leads only on its exact title. Between equal titles, what plays leads a channel or a
 * list, and the title as typed (accents too) a folded one; a radio archive's episode named like the search (a guest's
 * show) gets neither, so the artist's own page leads it, while the archive's shows and lists keep both. A playlist comes
 * after all of these, as anybody can give one the name of an artist or a show; just before it comes a channel that isn't
 * live, which has nothing on. An artist and a title name a release: the artist's own album leads their song of that name,
 * and both lead a video. After all of these comes whatever else
 * answers, also with a word mistyped.
 */
function rankWith(relevance: ReturnType<typeof searchRelevance>, query: string) {
  const { strength, credited, match } = relevance;
  const typed = query.trim().toLocaleLowerCase();
  return (hit: SearchHit) => {
    const words = credited(hit) ? 4 : strength(hit);
    if (words < 2 || (hit.live && words !== 3)) return hit.live || isPlaylist(hit) ? 0 : match(hit);
    if (words === 4) return words * 4 + (hit.kind === "Music" ? 2 : 0) + (hit.collection ? 1 : 0);
    if (isPlaylist(hit)) return words * 4 - 1;
    if (isOffline(hit)) return words * 4 - 0.5;
    if (hit.source === "Radio archives" && !hit.collection) return words * 4;
    return words * 4 + (hit.collection ? 0 : 2) + (hit.title.toLocaleLowerCase() === typed ? 1 : 0);
  };
}

export function topRank(query: string, typing = false) {
  return rankWith(searchRelevance(query, typing), query);
}

// Couch's own list, or one the house added.
const ownLists = ["avoid radio", "Radio playlists", "Live TV"];
const isOwnStation = (hit: SearchHit) =>
  ownLists.includes(hit.source) || (!!hit.held && hit.kind === "Radio");
const isArtist = (hit: SearchHit) => collectionName(hit) === "artist";
const isRecording = (hit: SearchHit) =>
  ["songs", "albums"].includes(groupOf(hit)) && !isPlaylist(hit);
const isFilmOrShow = (hit: SearchHit) =>
  groupOf(hit) === "films" || (hit.source === "Radio archives" && !!hit.collection);
/** What somebody made; a radio archive's byline is its station. */
const isWork = (hit: SearchHit) =>
  !isArtist(hit) && !isPlaylist(hit) && !hit.live && hit.source !== "Radio archives";

/**
 * What people most likely mean by a search: the first of these rules that anything found fits.
 * 1. An artist and a title together name one release.
 * 2. What the house saved, played or has up next, by its own name: an episode goes by its series', so the series comes
 *    first and the episode stands right under it.
 * 3. A station or a TV channel of the house's lists, by the words of its name ("nts 2", "rai 1").
 * 4. An artist of that name, whom at least two results of the source with their page are by: what a source finds for
 *    "Paranoid Android" is by Radiohead, not by the three who are called so.
 * 5. A film, a series or an archive's show of exactly that name.
 * 6. An artist as in 4, of nearly that name ("radiohed"), so a film called Heat comes before the band Heart.
 * 7. A song or an album of that name.
 * 8. Whatever else answers (`topRank`).
 * A song that Couch identified only leads to a search, so it never stands here. Within a rule, the title and artist that most sources agree on, then the one a source has first.
 */
export const leadingHit = (hits: readonly SearchHit[], query: string, typing = false) =>
  leading(hits, query, typing)?.hit;

type Rule = {
  fits: (hit: SearchHit) => boolean;
  /** No film that is still to come would come before it. */
  isCertain?: true;
  isRanked?: true;
};
function leading(found: readonly SearchHit[], query: string, typing: boolean) {
  const hits = found.filter((hit) => !hit.identified);
  if (!hits.length) return undefined;
  const relevance = searchRelevance(query, typing);
  const { credited, strength, isNearly } = relevance;
  const rank = rankWith(relevance, query);
  const sourceCounts = new Map<string, number>();
  const placeInSource = new Map<SearchHit, number>();
  const workCountBySourceArtist = new Map<string, number>();
  const worksByTitleArtist = new Map<string, SearchHit[]>();
  for (const hit of hits) {
    const index = sourceCounts.get(hit.source) ?? 0;
    placeInSource.set(hit, index);
    sourceCounts.set(hit.source, index + 1);
    if (!isWork(hit)) continue;
    const { titleText, artistText } = wordsOf(hit);
    const sourceArtist = `${hit.source}\0${artistText}`;
    workCountBySourceArtist.set(sourceArtist, (workCountBySourceArtist.get(sourceArtist) ?? 0) + 1);
    if (artistText) {
      const titleArtist = `${titleText}\0${artistText}`;
      const list = worksByTitleArtist.get(titleArtist);
      if (list) list.push(hit);
      else worksByTitleArtist.set(titleArtist, [hit]);
    }
  }
  const isKnown = (artist: SearchHit) =>
    (workCountBySourceArtist.get(`${artist.source}\0${wordsOf(artist).titleText}`) ?? 0) > 1;
  /** How many sources have the same title by the same artist, and the best place among its own that one gives it. */
  const agreement = (hit: SearchHit) => {
    const { titleText, artistText } = wordsOf(hit);
    const same = artistText ? worksByTitleArtist.get(`${titleText}\0${artistText}`) : undefined;
    const seenSources = new Set<string>([hit.source]);
    if (hit.also) for (const source of hit.also) seenSources.add(source);
    let place = placeInSource.get(hit) ?? -1;
    if (same) {
      for (const copy of same) {
        seenSources.add(copy.source);
        if (copy.also) for (const source of copy.also) seenSources.add(source);
        const copyPlace = placeInSource.get(copy) ?? -1;
        if (copyPlace < place) place = copyPlace;
      }
    }
    return { sources: seenSources.size, place };
  };
  const isNamed = (hit: SearchHit) => !hit.isEpisode && strength(hit) === 3;
  const rules: Rule[] = [
    { fits: credited, isCertain: true, isRanked: true },
    { fits: (hit) => !!hit.held && isNamed(hit), isCertain: true },
    { fits: (hit) => !!hit.isWatched && strength(hit) >= 2, isCertain: true },
    { fits: (hit) => isOwnStation(hit) && strength(hit) >= 2, isCertain: true },
    { fits: (hit) => isArtist(hit) && isNamed(hit) && isKnown(hit), isCertain: true },
    { fits: (hit) => isFilmOrShow(hit) && isNamed(hit), isCertain: true },
    { fits: (hit) => isArtist(hit) && isNearly(hit) && isKnown(hit) },
    { fits: (hit) => isRecording(hit) && isNamed(hit) },
    { fits: (hit) => rank(hit) > 0, isRanked: true },
  ];
  for (const { fits, isCertain = false, isRanked } of rules) {
    const matched = hits.filter(fits);
    if (!matched.length) continue;
    const [first] = matched
      .map((hit) => ({ hit, rank: isRanked ? rank(hit) : 0, ...agreement(hit) }))
      .toSorted(
        (a, b) =>
          b.rank - a.rank ||
          b.sources - a.sources ||
          a.place - b.place ||
          placeOf(a.hit) - placeOf(b.hit),
      );
    if (first) return { hit: first.hit, isCertain };
  }
  return undefined;
}
/** What the house has by the name that is asked for, or a station it saved: it leads whatever comes. */
function leadingOwn(hits: readonly SearchHit[], query: string, typing: boolean) {
  const own = leading(
    hits.filter((hit) => hit.held),
    query,
    typing,
  );
  return own?.isCertain ? own.hit : undefined;
}

// By then every source but YouTube and Radio archives had answered (measured on 6 queries, two to three times): what has
// something shows, and what comes later goes behind it.
const most = 700;
// And by then every one but Radio archives, which takes 2 to 5 s: a kind that has nothing yet no longer holds up those
// below it.
const nearlyAll = 1500;
// A busy Couch asks its sources in turn, so an artist's page can take longer than that. The best match waits for it, in its
// own room, since it stays once it shows; a source that hangs keeps it no longer than this.
const atLast = 3000;
const hasFilms = (source: string) => source !== houseSource && canReturn(source, "films");
/** Whose stations, artists and films come before a song of the same name (`leadingHit`). */
const canOutrank = (source: string) =>
  ownLists.includes(source) || [houseSource, "Spotify"].includes(source) || hasFilms(source);
/**
 * Whether nobody asked can have a better one than what is there, or has had the time to say so. A film site that hangs
 * holds up only what a film could come before, so nothing that `isCertain`.
 */
const isDecided = (asking: readonly string[], elapsed: number, isCertain = false) =>
  !asking.length ||
  elapsed >= atLast ||
  (elapsed >= most &&
    asking.every((source) => !canOutrank(source) || (isCertain && hasFilms(source))));
/** Which of these times has passed since `key` began, stopping once every source has answered. */
function useElapsed(key: string, active: boolean) {
  const [passed, setPassed] = useState({ key: "", time: 0 });
  useEffect(() => {
    if (!active) return;
    const timers = [most, nearlyAll, atLast].map((time) =>
      setTimeout(() => setPassed({ key, time }), time),
    );
    return () => timers.forEach(clearTimeout);
  }, [key, active]);
  return passed.key === key ? passed.time : 0;
}

const mayFill = (source: string, id: GroupId) => {
  if (source === houseSource || id === "house") return source === houseSource && id === "house";
  return id !== "shared" && canReturn(source, id);
};
/** The kinds that can show, in their order: from the top down, so nothing comes in above what one already looks at. */
export function readyGroups(
  groups: Group[],
  asking: string[],
  elapsed: number,
  shown: readonly GroupId[] = [],
  isTopSet = true,
) {
  const ready = new Set<GroupId>();
  // A film site that hangs holds up nothing: its films come in below what shows by then.
  const awaited = elapsed < most ? asking : asking.filter((source) => !hasFilms(source));
  for (const { id, hits } of groups) {
    // The best match may still be taken from the first of these.
    if (!isTopSet && id !== "shared" && id !== "house") break;
    const isOpen = awaited.some((source) => mayFill(source, id));
    const waits = isOpen && elapsed < (hits.length && id !== "house" ? most : nearlyAll);
    if (hits.length && (id === "house" || !waits)) ready.add(id);
    if (waits) break;
  }
  const byId = new Map(groups.map((group) => [group.id, group]));
  return [...new Set([...shown, ...ready])].flatMap((id) => {
    const group = byId.get(id);
    return group?.hits.length ? [group] : [];
  });
}

/**
 * The hit on top. It waits for most of the sources and for whoever can have a better one, because once it shows it stays:
 * a later one heads its own kind. Only while typing goes on (`before` isn't held) does it follow the text.
 */
export function bestMatch(
  hits: readonly SearchHit[],
  {
    query,
    typing = false,
    before,
    asking,
    elapsed,
    frozen = false,
  }: {
    query: string;
    typing?: boolean;
    before?: Pick<Shown, "best" | "isHeld">;
    asking: readonly string[];
    elapsed: number;
    frozen?: boolean;
  },
) {
  const was = before?.best;
  // A late hit naming the shown one as its copy stands for it from then on (foldCopies).
  const shown =
    was &&
    (hits.find((hit) => identityOf(hit) === identityOf(was)) ??
      hits.find((hit) => was.url && hit.copies?.includes(was.url)));
  if (shown && (before.isHeld || frozen)) return shown;
  // Taken before it shows below, and once all of the house is read: whichever of its lists came first decides nothing.
  // While typing it follows the text, and each letter reads the history anew, so there it doesn't wait.
  const isOwn = (typing || !asking.includes(houseSource)) && !!leadingOwn(hits, query, typing);
  if (!isOwn && !isDecided(asking, elapsed, true)) return shown;
  const lead = leading(hits, query, typing);
  return isOwn || isDecided(asking, elapsed, lead?.isCertain) ? lead?.hit : shown;
}

/**
 * What the house has leads only by its name (`own`). Else it stands at the head already, whoever answered first. What
 * leads goes on to, also as somebody saves it.
 */
export function whoMayLead(
  all: readonly SearchHit[],
  {
    query,
    typing = false,
    before,
  }: { query: string; typing?: boolean; before?: Pick<Shown, "ids" | "best"> },
) {
  const seen = new Set(before?.ids);
  const own = leadingOwn(
    all.filter((hit) => !seen.has(hit.id)),
    query,
    typing,
  );
  const led = before?.best && identityOf(before.best);
  return {
    own,
    candidates: all.filter((hit) => !hit.held || hit === own || identityOf(hit) === led),
  };
}

/** What a search already shows, which keeps its place. */
type Shown = {
  key: string;
  ids: string[];
  groups: Group[];
  best?: SearchHit;
  /** Typing has stopped, so what shows stays. */
  isHeld?: boolean;
};

const unlimited = () => Infinity;
const emptyLoose: SearchHit[] = [];

/**
 * One search as it is shown (`groupHits`, `readyGroups`, `leadingHit`): grouped once per update, and what shows keeps its
 * place while later answers go behind it, the best match too. `limit` is how
 * many of a group show, so a strong late answer comes right after them. `carried`: the hits of a shorter text stand in
 * until the sources answer, so nothing is held yet.
 */
export function useSearchGroups({
  summaries,
  house,
  query,
  asked,
  scope,
  typing = false,
  asking,
  frozen = false,
  carried = false,
  limit = unlimited,
}: {
  summaries: Record<string, SearchResultSummary>;
  /** What the house has, whether it answers or not. */
  house: SearchHit[];
  query: string;
  /** What the sources were asked: it follows a query being typed. */
  asked: string;
  scope: SearchScope;
  typing?: boolean;
  asking: string[];
  /** Somebody is choosing while the text is still answered. */
  frozen?: boolean;
  carried?: boolean;
  limit?: (group: GroupId) => number;
}) {
  const key = JSON.stringify([query, scope.kind, scope.source]);
  const isAnswered = !asking.length;
  const elapsed = useElapsed(
    JSON.stringify([asked, scope.kind, scope.source]),
    !!asked && !isAnswered,
  );
  const held = useRef<Shown>({ key, ids: [], groups: [] });
  const before = held.current.key === key ? held.current : undefined;
  // Once every source has answered, asking one again takes nothing away that shows.
  const [answeredKey, setAnsweredKey] = useState("");
  if (isAnswered && answeredKey !== key) setAnsweredKey(key);
  const answered = answeredKey === key;
  const { groups, loose } = useMemo(
    () => groupHits(summaries, { query, scope, typing }, house, before?.ids, answered),
    [summaries, house, key, typing, answered],
  );
  const waited = carried ? atLast : elapsed;
  const askingKey = asking.join("\0");
  const { best, ready, count } = useMemo(() => {
    const all = groups.flatMap((group) => group.hits);
    const seen = new Set(before?.ids);
    const { own, candidates } = whoMayLead(all, { query, typing, before });
    const nextBest = bestMatch(candidates, {
      query,
      typing,
      before,
      asking,
      elapsed: waited,
      frozen,
    });
    // It may lead once all of the house is read, so it doesn't show below meanwhile.
    const mayLead = !nextBest && asking.includes(houseSource) ? own : undefined;
    const settled = before?.groups ?? [];
    const nextReady = readyGroups(
      groups,
      asking,
      waited,
      settled.map((group) => group.id),
      !!nextBest || waited >= nearlyAll || isDecided(asking, waited, true),
    )
      // A row that already shows stays when a slow Couch makes it the best match at last, so nothing moves up.
      .map((group) => ({
        ...group,
        hits: group.hits.filter((hit) => hit !== mayLead && (hit !== nextBest || seen.has(hit.id))),
      }))
      .filter((group) => group.hits.length)
      .map((group) => {
        const place = settled.findIndex((other) => other.id === group.id);
        // The last one can still grow.
        const isFixed = place >= 0 && place < settled.length - 1;
        return {
          ...group,
          room: isFixed ? settled[place]?.room : Math.min(group.hits.length, limit(group.id)),
        };
      });
    return { best: nextBest, ready: nextReady, count: all.length };
  }, [groups, key, typing, askingKey, waited, frozen, limit]);
  const isHeld = !carried || isDecided(asking, elapsed);
  useLayoutEffect(() => {
    held.current = {
      key,
      ids: isHeld
        ? ready.flatMap((group) => group.hits.slice(0, limit(group.id)).map((hit) => hit.id))
        : [],
      groups: isHeld ? ready : [],
      best,
      isHeld,
    };
  }, [key, isHeld, ready, best, limit]);
  return {
    best,
    /** Its room is kept. */
    awaitsBest: !best && !answered,
    /** Nothing more comes, so what stands after the results stays where it is. */
    isComplete: answered,
    groups: ready,
    count,
    loose: answered ? loose : emptyLoose,
  };
}

/** The songs found of the artist a search leads with. */
export function artistSongs(best: SearchHit | undefined, groups: readonly Group[]) {
  if (!best || collectionName(best) !== "artist") return [];
  const songs = groups.find((group) => group.id === "songs")?.hits ?? [];
  const { by } = searchRelevance(best.title);
  return songs.filter(by);
}
