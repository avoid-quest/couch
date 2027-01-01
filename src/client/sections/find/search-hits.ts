import { artShape, type ArtShape } from "@/art-shape";
import { mediaSubtitle } from "@/components/MediaContext";
import { collectionSubtitle, metaLine } from "@/media-caption";
import { searchRelevance } from "@/search";
import { formatDay, formatRuntime } from "@/time-format";
import type { CollectionLink } from "../../../shared/media";
import { providerForUrl, spotifyLink } from "../../../shared/providers";
import { stationSources } from "../../../shared/radio";
import type { HistoryItem } from "../../../shared/viewing";
import type { SearchHit } from "./SearchOnlineResults";

export const catalogues = ["StreamingCommunity", "123MoviesFree", "AnimeSaturn", "AnimeUnity"];

export const names = (sources: string[]) =>
  sources.length > 1 ? `${sources.slice(0, -1).join(", ")} and ${sources.at(-1)}` : sources[0];

/** A hit's own artwork shape (art-shape.ts). */
export const shapeOf = (hit: SearchHit): ArtShape =>
  artShape(
    hit.source,
    hit.kind === "Radio"
      ? "station"
      : hit.collection === "Channel"
        ? "channel"
        : hit.collection
          ? "collection"
          : hit.context
            ? "episode"
            : "media",
  );

// A radio archive's list is one of a station's shows (its residents, series and styles read as shows too); a Spotify
// list is an artist, an album or a playlist.
export const collectionName = (hit: SearchHit) =>
  hit.collection !== "List"
    ? hit.collection
    : hit.source === "Radio archives"
      ? "show"
      : hit.source === "Spotify"
        ? (spotifyLink(hit.url ?? "")?.kind ?? hit.collection)
        : hit.collection;
const day = /^\d{4}-\d{2}-\d{2}$/;
// The byline, without what the collection's name already says (a Spotify artist's "Artist").
export const hitContext = (hit: SearchHit) =>
  metaLine(
    ...(collectionSubtitle(hit.meta, hit.collection, hit.source) ?? "")
      .split(" · ")
      .filter(
        (part) =>
          part !== hit.source &&
          part.toLowerCase() !== collectionName(hit)?.toLowerCase() &&
          mediaSubtitle({ subtitle: part, creator: hit.creator, collection: hit.context }),
      )
      .map((part) => (day.test(part) ? formatDay(part) : part)),
  );
/** One meta line by the caption rules: the byline the links don't already give, what an openable hit is, its length, then where else it is. */
export const hitMeta = (hit: SearchHit, showCollection = true) =>
  metaLine(
    hitContext(hit),
    showCollection && collectionName(hit),
    lengthOf(hit),
    !!hit.also?.length && `also on ${names(hit.also)}`,
  );
const lengthOf = (hit: SearchHit) => {
  if (hit.live || hit.collection || hit.duration == null) return undefined;
  return hit.position
    ? `${formatRuntime(Math.max(0, hit.duration - hit.position))} left`
    : formatRuntime(hit.duration);
};

/**
 * A result's one line, among others of every source: what it is (unless its `group` says so), who it is by, its length,
 * and where it is. That a song plays from elsewhere is its page's to say.
 */
export function resultMeta(hit: SearchHit, group?: string) {
  const what = collectionName(hit);
  const isSaid = group === "albums" && what?.toLowerCase() === "album";
  return metaLine(
    !!what && !isSaid && what[0]?.toUpperCase() + what.slice(1),
    hit.creator?.title,
    ...hitContext(hit)
      .split(", ")
      .filter((part) => !part.startsWith("plays from ")),
    lengthOf(hit),
    // A share says whose it is, and its group that it is one.
    hit.source !== "Shared sources" && names([hit.source, ...(hit.also ?? [])].filter(Boolean)),
  );
}

/** A hit's addresses, for the level while it plays: its page, or its station (by its source or its stream). */
export const hitSources = (hit: SearchHit) => [
  hit.url,
  ...(hit.radio ? stationSources(hit.radio) : []),
  hit.channel && `iptv:${hit.channel.id}`,
];

/**
 * A hit as Search presses it: an episode, track, video or stream plays, an album, set or show plays all, and Open (its
 * page) moves to its menu; a film, series or channel keeps Open.
 */
export function pressPlays(hit: SearchHit): SearchHit {
  if (!["Open", "Details"].includes(hit.primary.label) || catalogues.includes(hit.source))
    return hit;
  const play = hit.actions.find(
    (action) => ["Play", "Play all", "Continue"].includes(action.label) && action.run,
  );
  if (!play) return hit;
  return {
    ...hit,
    primary: { label: play.label, run: play.run!, disabled: play.disabled },
    actions: [
      { label: hit.primary.label, run: hit.primary.run, disabled: hit.primary.disabled },
      ...hit.actions,
    ],
  };
}

/** The channel a query names of which somebody watched more than one video, the most watched first: that is who is meant. */
export function watchedChannel(query: string, played: readonly HistoryItem[]) {
  const { strength } = searchRelevance(query);
  const times = new Map<string, { channel: CollectionLink; count: number }>();
  for (const { creator } of played) {
    if (!creator || providerForUrl(creator.url) !== "youtube" || strength(creator.title) < 2)
      continue;
    const count = (times.get(creator.url)?.count ?? 0) + 1;
    times.set(creator.url, { channel: creator, count });
  }
  const most = [...times.values()].toSorted((a, b) => b.count - a.count)[0];
  return most && most.count > 1 ? most.channel : undefined;
}
