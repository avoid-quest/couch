import { Predicate } from "effect";

import { artShape, type ArtShape } from "@/art-shape";
import { mediaSubtitle } from "@/components/MediaContext";
import { canPress } from "@/components/RowMenu";
import { collectionSubtitle, metaLine } from "@/media-caption";
import { searchRelevance } from "@/search";
import { formatDay, formatRuntime } from "@/time-format";

import type { CollectionLink } from "../../../shared/media";
import { providerForUrl, spotifyLink } from "../../../shared/providers";
import { stationSources } from "../../../shared/radio";
import type { HistoryItem } from "../../../shared/viewing";
import type { SearchHit } from "./SearchOnlineResults";

export const catalogues = [
  "StreamingCommunity",
  "123MoviesFree",
  "AnimeSaturn",
  "AnimeUnity",
];

export const names = (sources: string[]) =>
  sources.length > 1
    ? `${sources.slice(0, -1).join(", ")} and ${sources.at(-1)}`
    : sources[0];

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
            : "media"
  );

export const collectionName = (hit: SearchHit) =>
  hit.collection !== "List"
    ? hit.collection
    : hit.source === "Radio archives"
      ? "show"
      : hit.source === "Spotify"
        ? (spotifyLink(hit.url ?? "")?.kind ?? hit.collection)
        : hit.collection;
const day = /^\d{4}-\d{2}-\d{2}$/u;
const hitContext = (hit: SearchHit) =>
  metaLine(
    ...(collectionSubtitle(hit.meta, hit.collection, hit.source) ?? "")
      .split(" · ")
      .filter(
        (part) =>
          part !== hit.source &&
          part.toLowerCase() !== collectionName(hit)?.toLowerCase() &&
          mediaSubtitle({
            subtitle: part,
            creator: hit.creator,
            collection: hit.context,
          })
      )
      .map((part) => (day.test(part) ? formatDay(part) : part))
  );
export const hitMeta = (hit: SearchHit, showCollection = true) =>
  metaLine(
    hitContext(hit),
    showCollection && collectionName(hit),
    lengthOf(hit),
    !!hit.also?.length && `also on ${names(hit.also)}`
  );
const lengthOf = (hit: SearchHit) => {
  if (hit.live || hit.collection || Predicate.isNullish(hit.duration))
    return undefined;
  return hit.position
    ? `${formatRuntime(Math.max(0, hit.duration - hit.position))} left`
    : formatRuntime(hit.duration);
};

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
    hit.source !== "Shared sources" &&
      names([hit.source, ...(hit.also ?? [])].filter(Boolean))
  );
}

export const hitSources = (hit: SearchHit) => [
  hit.url,
  ...(hit.radio ? stationSources(hit.radio) : []),
  hit.channel && `iptv:${hit.channel.id}`,
];

export function pressPlays(hit: SearchHit): SearchHit {
  if (
    !["Open", "Details"].includes(hit.primary.label) ||
    catalogues.includes(hit.source)
  )
    return hit;
  const play = hit.actions
    .filter(canPress)
    .find(({ label }) => ["Play", "Play all", "Continue"].includes(label));
  if (!play) return hit;
  return {
    ...hit,
    primary: { label: play.label, run: play.run, disabled: play.disabled },
    actions: [
      {
        label: hit.primary.label,
        run: hit.primary.run,
        disabled: hit.primary.disabled,
      },
      ...hit.actions,
    ],
  };
}

export function watchedChannel(query: string, played: readonly HistoryItem[]) {
  const { strength } = searchRelevance(query);
  const times = new Map<string, { channel: CollectionLink; count: number }>();
  for (const { creator } of played) {
    if (
      !creator ||
      providerForUrl(creator.url) !== "youtube" ||
      strength(creator.title) < 2
    )
      continue;
    const count = (times.get(creator.url)?.count ?? 0) + 1;
    times.set(creator.url, { channel: creator, count });
  }
  const most = [...times.values()].toSorted((a, b) => b.count - a.count)[0];
  return most && most.count > 1 ? most.channel : undefined;
}
