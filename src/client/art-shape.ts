/**
 * Artwork's true shape, one per kind of item: 2:3 posters for films and series, 16:9 frames for videos and streams,
 * squares for music, stations, people and channels. A picture that has loaded shows in its own.
 */
import type { ForLaterItem } from "../shared/for-later";
import { musicProviders, providerNames, type ProviderItem } from "../shared/providers";
import type { QueueEntry } from "../shared/protocol";
import { isRadio } from "../shared/radio";
import type { HistoryItem } from "../shared/viewing";
import { savedSourceLabel } from "./saved-source";
import { sourceLabel } from "./source-label";

export type ArtShape = "poster" | "square" | "video";
export type ArtKind = "media" | "episode" | "collection" | "channel" | "station";

/** Each kind's shape, as width over height, until the picture's own is known. */
export const shapeRatio = {
  video: 16 / 9,
  poster: 2 / 3,
  square: 1,
} as const satisfies Record<ArtShape, number>;
export const artAspect = {
  poster: "aspect-[2/3]",
  square: "aspect-square",
  video: "aspect-video",
} as const satisfies Record<ArtShape, string>;

// The catalogues' films and series come as posters; their episodes are frames from the episode.
const catalogues = new Set(["StreamingCommunity", "123MoviesFree", "AnimeSaturn", "AnimeUnity"]);
const music = new Set([...musicProviders].map((provider) => providerNames[provider]));

/** Whether a source has only sound, whatever its picture's shape; `source` as in artShape. */
export const hasOnlySound = (source: string | undefined) =>
  source === "Radio" || music.has(source ?? "");

/** `source` is where the item comes from as people know it (sourceLabel, a provider's name, "Radio"). */
export function artShape(source: string | undefined, kind: ArtKind = "media"): ArtShape {
  if (kind === "station" || source === "Radio") return "square";
  if (kind === "channel") return "square";
  if (music.has(source ?? "")) return "square";
  // Twitch's only lists are its categories, whose box art is a poster.
  if (source === "Twitch" && kind === "collection") return "poster";
  return catalogues.has(source ?? "") && kind !== "episode" ? "poster" : "video";
}

/** An episode is a frame, the rest go by their source. */
export const itemShape = (source: string | undefined, episode: boolean) =>
  artShape(source, episode ? "episode" : "media");
/** A provider's item by its kind; `source` is the provider's name. */
export const providerItemShape = (
  source: string,
  item: Pick<ProviderItem, "kind" | "collection">,
) =>
  artShape(
    source,
    item.kind === "channel"
      ? "channel"
      : item.kind === "collection"
        ? "collection"
        : item.collection
          ? "episode"
          : "media",
  );
export const historyShape = (item: HistoryItem) => itemShape(item.sourceLabel, !!item.collection);
export const savedShape = (item: ForLaterItem) =>
  itemShape(savedSourceLabel(item), !!item.collection);

/** An entry's artwork shape: a station is square, an episode a frame, the rest go by their source. */
export const entryShape = (entry: QueueEntry): ArtShape =>
  isRadio(entry)
    ? "square"
    : artShape(sourceLabel(entry.source), entry.collection ? "episode" : "media");

/** The shape most of a shelf's or a list's items have; a tie keeps the first item's. */
export function majorityShape(shapes: readonly ArtShape[], fallback: ArtShape = "video"): ArtShape {
  const counts = new Map<ArtShape, number>();
  for (const shape of shapes) counts.set(shape, (counts.get(shape) ?? 0) + 1);
  let best = shapes[0] ?? fallback;
  for (const [shape, count] of counts) if (count > (counts.get(best) ?? 0)) best = shape;
  return best;
}
