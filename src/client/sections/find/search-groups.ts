import { namesItsSong } from "@avoid.quest/sources";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import type { MenuAction } from "@/components/RowMenu";

import { providerForUrl } from "../../../shared/providers";
import {
  answering,
  foldCopies,
  identityOf,
  searchRelevance,
  wordsOf,
} from "../../search";
import {
  canReturn,
  houseSource,
  resultKinds,
  type ResultKind,
  type SearchKind,
} from "../../search-route";
import type { SearchScope } from "../../search-scope";
import { catalogues, collectionName } from "./search-hits";
import type { SearchHit, SearchResultSummary } from "./SearchOnlineResults";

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
const sourcePlace = new Map(
  sourceOrder.map((source, index) => [source, index])
);
const placeOf = (hit: SearchHit) => sourcePlace.get(hit.source) ?? -1;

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
export type Group = { id: GroupId; hits: SearchHit[]; room?: number };

const named = 3;
const isPlaylist = (hit: SearchHit) =>
  !hit.held && ["List", "playlist"].includes(collectionName(hit) ?? "");
const isOffline = (hit: SearchHit) =>
  hit.collection === "Channel" && hit.live === false;
const isSong = (hit: SearchHit) =>
  ["Bandcamp", ""].includes(hit.source) ||
  namesItsSong({
    source: providerForUrl(hit.url ?? ""),
    creator: hit.creator && { name: hit.creator.title },
    durationSec: hit.duration ?? undefined,
    live: hit.live,
  });
const known = new WeakMap<SearchHit, GroupId>();
function groupOf(hit: SearchHit): GroupId {
  const group = known.get(hit) ?? sortedUnder(hit);
  known.set(hit, group);
  return group;
}
function sortedUnder(hit: SearchHit): GroupId {
  if (hit.source === "Shared sources") return "shared";
  if (
    hit.collection === "Channel" ||
    hit.source === "Twitch" ||
    collectionName(hit) === "artist"
  )
    return "channels";
  if (
    hit.kind === "Radio" ||
    hit.channel ||
    (hit.source === "RaiPlay" && hit.live)
  )
    return "stations";
  if (
    catalogues.includes(hit.source) ||
    (hit.source === "RaiPlay" && hit.collection)
  )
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
function withVerbs(own: MenuAction[], more: MenuAction[]) {
  const said = new Set([
    ...own.map((action) => action.label),
    "Open",
    "Play",
    "Play all",
  ]);
  return [...own, ...more.filter((action) => !said.has(action.label))];
}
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

export function groupHits(
  summaries: Record<string, SearchResultSummary>,
  {
    query,
    scope,
    typing = false,
  }: { query: string; scope: SearchScope; typing?: boolean },
  house: SearchHit[] = [],
  shown: readonly string[] = [],
  answered = false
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
    const own = new Map<string, SearchHit>();
    for (const hit of house) {
      if (
        scope.source !== everySource &&
        scope.source !== houseSource &&
        scope.source !== hit.source
      )
        continue;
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
    const list: {
      hit: SearchHit;
      nth: number;
      strength: number;
      place: number;
    }[] = [];
    for (const hit of hits) {
      if (!hit.held && !isOfKind(hit, scope.kind)) continue;
      const raw = scores.get(hit) ?? match(hit);
      scores.set(hit, raw);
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
      placeOf(a.hit) - placeOf(b.hit)
  );
  const found = foldCopies(ranked.map(({ hit }) => hit));
  const isTyped = ranked.some(({ strength }) => strength >= 1);
  const enough = (hit: SearchHit) => {
    if (!isTyped) return 0.1;
    return isOffline(hit) ? 1 : named / 10;
  };
  const isClose = (hit: SearchHit) =>
    places.has(hit.id) || (scores.get(hit) ?? match(hit)) >= enough(hit);
  const isAnswer = answering(found, isClose, answered);
  const answers = found.filter((hit) =>
    hit.held ? isClose(hit) : isAnswer(hit)
  );
  const standsUnder = (hit: SearchHit) =>
    hit.held && !scope.kind ? "house" : groupOf(hit);
  const under = new Map<GroupId, SearchHit[]>(groupIds.map((id) => [id, []]));
  for (const hit of answers) under.get(standsUnder(hit))?.push(hit);
  return {
    groups: Array.from(under, ([id, hits]) => ({ id, hits })),
    loose: found.filter((hit) => !hit.held && !isAnswer(hit)),
  };
}

function rankWith(
  relevance: ReturnType<typeof searchRelevance>,
  query: string
) {
  const { strength, credited, match } = relevance;
  const typed = query.trim().toLocaleLowerCase();
  return (hit: SearchHit) => {
    const words = credited(hit) ? 4 : strength(hit);
    if (words < 2 || (hit.live && words !== 3))
      return hit.live || isPlaylist(hit) ? 0 : match(hit);
    if (words === 4)
      return (
        words * 4 + (hit.kind === "Music" ? 2 : 0) + (hit.collection ? 1 : 0)
      );
    if (isPlaylist(hit)) return words * 4 - 1;
    if (isOffline(hit)) return words * 4 - 0.5;
    if (hit.source === "Radio archives" && !hit.collection) return words * 4;
    return (
      words * 4 +
      (hit.collection ? 0 : 2) +
      (hit.title.toLocaleLowerCase() === typed ? 1 : 0)
    );
  };
}

export function topRank(query: string, typing = false) {
  return rankWith(searchRelevance(query, typing), query);
}

const ownLists = ["avoid radio", "Radio playlists", "Live TV"];
const isOwnStation = (hit: SearchHit) =>
  ownLists.includes(hit.source) || (!!hit.held && hit.kind === "Radio");
const isArtist = (hit: SearchHit) => collectionName(hit) === "artist";
const isRecording = (hit: SearchHit) =>
  ["songs", "albums"].includes(groupOf(hit)) && !isPlaylist(hit);
const isFilmOrShow = (hit: SearchHit) =>
  groupOf(hit) === "films" ||
  (hit.source === "Radio archives" && !!hit.collection);
const isWork = (hit: SearchHit) =>
  !isArtist(hit) &&
  !isPlaylist(hit) &&
  !hit.live &&
  hit.source !== "Radio archives";

export const leadingHit = (
  hits: readonly SearchHit[],
  query: string,
  typing = false
) => leading(hits, query, typing)?.hit;

type Rule = {
  fits: (hit: SearchHit) => boolean;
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
    workCountBySourceArtist.set(
      sourceArtist,
      (workCountBySourceArtist.get(sourceArtist) ?? 0) + 1
    );
    if (artistText) {
      const titleArtist = `${titleText}\0${artistText}`;
      const list = worksByTitleArtist.get(titleArtist);
      if (list) list.push(hit);
      else worksByTitleArtist.set(titleArtist, [hit]);
    }
  }
  const isKnown = (artist: SearchHit) =>
    (workCountBySourceArtist.get(
      `${artist.source}\0${wordsOf(artist).titleText}`
    ) ?? 0) > 1;
  const agreement = (hit: SearchHit) => {
    const { titleText, artistText } = wordsOf(hit);
    const same = artistText
      ? worksByTitleArtist.get(`${titleText}\0${artistText}`)
      : undefined;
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
    {
      fits: (hit) => isArtist(hit) && isNamed(hit) && isKnown(hit),
      isCertain: true,
    },
    { fits: (hit) => isFilmOrShow(hit) && isNamed(hit), isCertain: true },
    { fits: (hit) => isArtist(hit) && isNearly(hit) && isKnown(hit) },
    { fits: (hit) => isRecording(hit) && isNamed(hit) },
    { fits: (hit) => rank(hit) > 0, isRanked: true },
  ];
  for (const { fits, isCertain = false, isRanked } of rules) {
    const matched = hits.filter(fits);
    if (!matched.length) continue;
    const [first] = matched
      .map((hit) => ({
        hit,
        rank: isRanked ? rank(hit) : 0,
        ...agreement(hit),
      }))
      .toSorted(
        (a, b) =>
          b.rank - a.rank ||
          b.sources - a.sources ||
          a.place - b.place ||
          placeOf(a.hit) - placeOf(b.hit)
      );
    if (first) return { hit: first.hit, isCertain };
  }
  return undefined;
}
function leadingOwn(
  hits: readonly SearchHit[],
  query: string,
  typing: boolean
) {
  const own = leading(
    hits.filter((hit) => hit.held),
    query,
    typing
  );
  return own?.isCertain ? own.hit : undefined;
}

const most = 700;
const nearlyAll = 1500;
const atLast = 3000;
const hasFilms = (source: string) =>
  source !== houseSource && canReturn(source, "films");
const canOutrank = (source: string) =>
  ownLists.includes(source) ||
  [houseSource, "Spotify"].includes(source) ||
  hasFilms(source);
const isDecided = (
  asking: readonly string[],
  elapsed: number,
  isCertain = false
) =>
  !asking.length ||
  elapsed >= atLast ||
  (elapsed >= most &&
    asking.every(
      (source) => !canOutrank(source) || (isCertain && hasFilms(source))
    ));
function useElapsed(key: string, active: boolean) {
  const [passed, setPassed] = useState({ key: "", time: 0 });
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- Timers say how long a search has waited for its sources.
  useEffect(() => {
    if (!active) return;
    const timers = [most, nearlyAll, atLast].map((time) =>
      setTimeout(() => setPassed({ key, time }), time)
    );
    return () => timers.forEach(clearTimeout);
  }, [key, active]);
  return passed.key === key ? passed.time : 0;
}

const mayFill = (source: string, id: GroupId) => {
  if (source === houseSource || id === "house")
    return source === houseSource && id === "house";
  return id !== "shared" && canReturn(source, id);
};
export function readyGroups(
  groups: Group[],
  asking: string[],
  elapsed: number,
  shown: readonly GroupId[] = [],
  isTopSet = true
) {
  const ready = new Set<GroupId>();
  const awaited =
    elapsed < most ? asking : asking.filter((source) => !hasFilms(source));
  for (const { id, hits } of groups) {
    if (!isTopSet && id !== "shared" && id !== "house") break;
    const isOpen = awaited.some((source) => mayFill(source, id));
    const waits =
      isOpen && elapsed < (hits.length && id !== "house" ? most : nearlyAll);
    if (hits.length && (id === "house" || !waits)) ready.add(id);
    if (waits) break;
  }
  const byId = new Map(groups.map((group) => [group.id, group]));
  return [...new Set([...shown, ...ready])].flatMap((id) => {
    const group = byId.get(id);
    return group?.hits.length ? [group] : [];
  });
}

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
  }
) {
  const was = before?.best;
  const shown =
    was &&
    (hits.find((hit) => identityOf(hit) === identityOf(was)) ??
      hits.find((hit) => was.url && hit.copies?.includes(was.url)));
  if (shown && (before.isHeld || frozen)) return shown;
  const isOwn =
    (typing || !asking.includes(houseSource)) &&
    !!leadingOwn(hits, query, typing);
  if (!isOwn && !isDecided(asking, elapsed, true)) return shown;
  const lead = leading(hits, query, typing);
  return isOwn || isDecided(asking, elapsed, lead?.isCertain)
    ? lead?.hit
    : shown;
}

export function whoMayLead(
  all: readonly SearchHit[],
  {
    query,
    typing = false,
    before,
  }: { query: string; typing?: boolean; before?: Pick<Shown, "ids" | "best"> }
) {
  const seen = new Set(before?.ids);
  const own = leadingOwn(
    all.filter((hit) => !seen.has(hit.id)),
    query,
    typing
  );
  const led = before?.best && identityOf(before.best);
  return {
    own,
    candidates: all.filter(
      (hit) => !hit.held || hit === own || identityOf(hit) === led
    ),
  };
}

type Shown = {
  key: string;
  ids: string[];
  groups: Group[];
  best?: SearchHit;
  isHeld?: boolean;
};

const unlimited = () => Infinity;
const emptyLoose: SearchHit[] = [];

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
  house: SearchHit[];
  query: string;
  asked: string;
  scope: SearchScope;
  typing?: boolean;
  asking: string[];
  frozen?: boolean;
  carried?: boolean;
  limit?: (group: GroupId) => number;
}) {
  const { kind, source } = scope;
  const key = JSON.stringify([query, kind, source]);
  const isAnswered = !asking.length;
  const elapsed = useElapsed(
    JSON.stringify([asked, kind, source]),
    !!asked && !isAnswered
  );
  const held = useRef<Shown>({ key, ids: [], groups: [] });
  // oxlint-disable-next-line react/refs -- What stands on the screen keeps its place among what arrives, and never draws it anew by itself.
  const before = held.current.key === key ? held.current : undefined;
  const [answeredKey, setAnsweredKey] = useState("");
  if (isAnswered && answeredKey !== key) setAnsweredKey(key);
  const answered = answeredKey === key;
  const { groups, loose } = useMemo(
    () =>
      groupHits(
        summaries,
        { query, scope: { kind, source }, typing },
        house,
        before?.ids,
        answered
      ),
    // oxlint-disable-next-line react/memo-dependencies -- What stood there before counts only when something arrives.
    [summaries, house, query, kind, source, typing, answered]
  );
  const waited = carried ? atLast : elapsed;
  const askingKey = asking.join("\0");
  const { best, ready, count } = useMemo(() => {
    const unanswered = askingKey ? askingKey.split("\0") : [];
    const all = groups.flatMap((group) => group.hits);
    const seen = new Set(before?.ids);
    const { own, candidates } = whoMayLead(all, { query, typing, before });
    const nextBest = bestMatch(candidates, {
      query,
      typing,
      before,
      asking: unanswered,
      elapsed: waited,
      frozen,
    });
    const mayLead =
      !nextBest && unanswered.includes(houseSource) ? own : undefined;
    const settled = before?.groups ?? [];
    const fixedRooms = new Map(
      settled.slice(0, -1).map((group) => [group.id, group.room])
    );
    const nextReady = readyGroups(
      groups,
      unanswered,
      waited,
      settled.map((group) => group.id),
      !!nextBest || waited >= nearlyAll || isDecided(unanswered, waited, true)
    )
      .map((group) => ({
        ...group,
        hits: group.hits.filter(
          (hit) => hit !== mayLead && (hit !== nextBest || seen.has(hit.id))
        ),
      }))
      .filter((group) => group.hits.length)
      .map((group) => ({
        ...group,
        room: fixedRooms.has(group.id)
          ? fixedRooms.get(group.id)
          : Math.min(group.hits.length, limit(group.id)),
      }));
    return { best: nextBest, ready: nextReady, count: all.length };
    // oxlint-disable-next-line react/memo-dependencies -- What stood there before counts only when something arrives.
  }, [groups, query, typing, askingKey, waited, frozen, limit]);
  const isHeld = !carried || isDecided(asking, elapsed);
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- What the screen shows is kept for the next result that arrives.
  useLayoutEffect(() => {
    held.current = {
      key,
      ids: isHeld
        ? ready.flatMap((group) =>
            group.hits.slice(0, limit(group.id)).map((hit) => hit.id)
          )
        : [],
      groups: isHeld ? ready : [],
      best,
      isHeld,
    };
  }, [held, key, isHeld, ready, best, limit]);
  return {
    best,
    awaitsBest: !best && !answered,
    isComplete: answered,
    groups: ready,
    count,
    loose: answered ? loose : emptyLoose,
  };
}

export function artistSongs(
  best: SearchHit | undefined,
  groups: readonly Group[]
) {
  if (!best || collectionName(best) !== "artist") return [];
  const songs = groups.find((group) => group.id === "songs")?.hits ?? [];
  const { by } = searchRelevance(best.title);
  return songs.filter(by);
}
