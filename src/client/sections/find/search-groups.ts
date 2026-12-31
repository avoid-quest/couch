import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { namesItsSong } from "@avoid.quest/sources";
import {
  answering,
  canReturn,
  foldCopies,
  houseSource,
  identityOf,
  resultKinds,
  searchRelevance,
  wordsOf,
  type ResultKind,
  type SearchKind,
} from "../../search";
import type { MenuAction } from "@/components/RowMenu";
import type { SearchScope } from "../../search-palette";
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
const placeOf = (hit: SearchHit) => sourceOrder.indexOf(hit.source);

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
  // A page the house has is its own hit, which gains what only its source knows (its length, Hide, Add to Home).
  const own = new Map(
    house
      .filter((hit) => [everySource, houseSource, hit.source].includes(scope.source))
      // Its own search would only lead back to it.
      .filter((hit) => !hit.identified || !credited(hit))
      .map((hit) => [identityOf(hit), hit]),
  );
  const online = sourceOrder.map((source) =>
    scope.source !== everySource && scope.source !== source
      ? []
      : (summaries[source]?.hits ?? []).filter((hit) => {
          const identity = identityOf(hit),
            held = own.get(identity);
          if (!held) return true;
          own.set(identity, {
            ...held,
            duration: held.duration ?? hit.duration,
            actions: withVerbs(held.actions, hit.actions),
          });
          return false;
        }),
  );
  const ranked = [[...own.values()], ...online].flatMap((hits) => {
    const counts = new Map<string, number>();
    return hits
      .filter((hit) => isOfKind(hit, scope.kind))
      .map((hit) => {
        // Anybody can give a playlist the name of an artist, so it follows what is theirs.
        const strength = isPlaylist(hit) ? Math.min(1, match(hit)) : match(hit);
        const equals = `${groupOf(hit)} ${strength}`,
          nth = counts.get(equals) ?? 0;
        counts.set(equals, nth + 1);
        return { hit, nth, strength, place: places.get(hit.id) ?? Infinity };
      });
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
  const isClose = (hit: SearchHit) => places.has(hit.id) || match(hit) >= enough(hit);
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
export function topRank(query: string, typing = false) {
  const { strength, credited, match } = searchRelevance(query, typing);
  const typed = query.trim().toLocaleLowerCase();
  return (hit: SearchHit) => {
    const words = credited(hit) ? 4 : strength(hit.title);
    if (words < 2 || (hit.live && words !== 3)) return hit.live || isPlaylist(hit) ? 0 : match(hit);
    if (words === 4) return words * 4 + (hit.kind === "Music" ? 2 : 0) + (hit.collection ? 1 : 0);
    if (isPlaylist(hit)) return words * 4 - 1;
    if (isOffline(hit)) return words * 4 - 0.5;
    if (hit.source === "Radio archives" && !hit.collection) return words * 4;
    return words * 4 + (hit.collection ? 0 : 2) + (hit.title.toLocaleLowerCase() === typed ? 1 : 0);
  };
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
 * 2. What the house saved, played or has up next, by its name.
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
  const { credited, strength, isNearly } = searchRelevance(query, typing);
  const rank = topRank(query, typing);
  const works = hits.filter(isWork).map((hit) => ({
    hit,
    title: wordsOf(hit).title.join(" "),
    by: wordsOf(hit).artist.join(" "),
  }));
  const isKnown = (artist: SearchHit) => {
    const name = wordsOf(artist).title.join(" ");
    return works.filter(({ hit, by }) => by === name && hit.source === artist.source).length > 1;
  };
  /** How many sources have the same title by the same artist, and the best place among its own that one gives it. */
  const agreement = (hit: SearchHit) => {
    const title = wordsOf(hit).title.join(" "),
      by = wordsOf(hit).artist.join(" ");
    const same = by ? works.filter((work) => work.title === title && work.by === by) : [];
    const copies = [hit, ...same.map((work) => work.hit)];
    return {
      sources: new Set(copies.flatMap((copy) => [copy.source, ...(copy.also ?? [])])).size,
      place: Math.min(
        ...copies.map((copy) => hits.filter((other) => other.source === copy.source).indexOf(copy)),
      ),
    };
  };
  const isNamed = (hit: SearchHit) => strength(hit.title) === 3;
  const rules: Rule[] = [
    { fits: credited, isCertain: true, isRanked: true },
    { fits: (hit) => !!hit.held && isNamed(hit), isCertain: true },
    { fits: (hit) => isOwnStation(hit) && strength(hit.title) >= 2, isCertain: true },
    { fits: (hit) => isArtist(hit) && isNamed(hit) && isKnown(hit), isCertain: true },
    { fits: (hit) => isFilmOrShow(hit) && isNamed(hit), isCertain: true },
    { fits: (hit) => isArtist(hit) && isNearly(hit.title) && isKnown(hit) },
    { fits: (hit) => isRecording(hit) && isNamed(hit) },
    { fits: (hit) => rank(hit) > 0, isRanked: true },
  ];
  for (const { fits, isCertain = false, isRanked } of rules) {
    const [first] = hits
      .filter(fits)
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
/** Which of these times has passed since `key` began. */
function useElapsed(key: string) {
  const [passed, setPassed] = useState({ key: "", time: 0 });
  useEffect(() => {
    const timers = [most, nearlyAll, atLast].map((time) =>
      setTimeout(() => setPassed({ key, time }), time),
    );
    return () => timers.forEach(clearTimeout);
  }, [key]);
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
    (hits.find((hit) => hit.id === was.id) ??
      hits.find((hit) => was.url && hit.copies?.includes(was.url)));
  if (shown && (before.isHeld || frozen)) return shown;
  // What the house has by that name, or a station it saved, leads whatever comes. It is taken before it shows below.
  const own = leading(
    hits.filter((hit) => hit.held),
    query,
    typing,
  );
  const isOwn = !!own?.isCertain;
  if (!isOwn && !isDecided(asking, elapsed, true)) return shown;
  const lead = leading(hits, query, typing);
  return isOwn || isDecided(asking, elapsed, lead?.isCertain) ? lead?.hit : shown;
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
  limit = () => Infinity,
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
  const elapsed = useElapsed(JSON.stringify([asked, scope.kind, scope.source]));
  const held = useRef<Shown>({ key, ids: [], groups: [] });
  const before = held.current.key === key ? held.current : undefined;
  const isAnswered = !asking.length;
  // Once every source has answered, asking one again takes nothing away that shows.
  const [answeredKey, setAnsweredKey] = useState("");
  if (isAnswered && answeredKey !== key) setAnsweredKey(key);
  const answered = answeredKey === key;
  const { groups, loose } = useMemo(
    () => groupHits(summaries, { query, scope, typing }, house, before?.ids, answered),
    [summaries, house, key, typing, answered],
  );
  const all = groups.flatMap((group) => group.hits);
  const waited = carried ? atLast : elapsed;
  const seen = new Set(before?.ids);
  // What the house has stands at the head already, unless it leads at once by its name.
  const candidates = all.filter((hit) => !hit.held || !seen.has(hit.id));
  const best = bestMatch(candidates, {
    query,
    typing,
    before,
    asking,
    elapsed: waited,
    frozen,
  });
  const settled = before?.groups ?? [];
  const ready = readyGroups(
    groups,
    asking,
    waited,
    settled.map((group) => group.id),
    !!best || waited >= nearlyAll || isDecided(asking, waited, true),
  )
    // A row that already shows stays when a slow Couch makes it the best match at last, so nothing moves up.
    .map((group) => ({
      ...group,
      hits: group.hits.filter((hit) => hit !== best || seen.has(hit.id)),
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
  });
  return {
    best,
    /** Its room is kept. */
    awaitsBest: !best && !answered,
    /** Nothing more comes, so what stands after the results stays where it is. */
    isComplete: answered,
    groups: ready,
    count: all.length,
    loose: answered ? loose : [],
  };
}

/** The songs found of the artist a search leads with. */
export function artistSongs(best: SearchHit | undefined, groups: readonly Group[]) {
  if (!best || collectionName(best) !== "artist") return [];
  const songs = groups.find((group) => group.id === "songs")?.hits ?? [];
  const { by } = searchRelevance(best.title);
  return songs.filter(by);
}
