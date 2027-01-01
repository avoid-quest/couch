import type { ForLaterItem } from "../shared/for-later";
import type { QueueEntry } from "../shared/protocol";
import {
  musicProviders,
  providerNames,
  type ProviderItem,
} from "../shared/providers";
import { isRadio } from "../shared/radio";
import type { HistoryItem } from "../shared/viewing";
import { savedSourceLabel } from "./saved-source";
import { sourceLabel } from "./source-label";

export type ArtShape = "poster" | "square" | "video";
export type ArtKind =
  | "media"
  | "episode"
  | "collection"
  | "channel"
  | "station";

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

const catalogues = new Set([
  "StreamingCommunity",
  "123MoviesFree",
  "AnimeSaturn",
  "AnimeUnity",
]);
const music = new Set(
  [...musicProviders].map((provider) => providerNames[provider])
);

export const hasOnlySound = (source: string | undefined) =>
  source === "Radio" || music.has(source ?? "");

export function artShape(
  source: string | undefined,
  kind: ArtKind = "media"
): ArtShape {
  if (kind === "station" || source === "Radio") return "square";
  if (kind === "channel") return "square";
  if (music.has(source ?? "")) return "square";
  if (source === "Twitch" && kind === "collection") return "poster";
  return catalogues.has(source ?? "") && kind !== "episode"
    ? "poster"
    : "video";
}

export const itemShape = (source: string | undefined, episode: boolean) =>
  artShape(source, episode ? "episode" : "media");
export const providerItemShape = (
  source: string,
  item: Pick<ProviderItem, "kind" | "collection">
) =>
  artShape(
    source,
    item.kind === "channel"
      ? "channel"
      : item.kind === "collection"
        ? "collection"
        : item.collection
          ? "episode"
          : "media"
  );
export const historyShape = (item: HistoryItem) =>
  itemShape(item.sourceLabel, !!item.collection);
export const savedShape = (item: ForLaterItem) =>
  itemShape(savedSourceLabel(item), !!item.collection);

export const entryShape = (entry: QueueEntry): ArtShape =>
  isRadio(entry)
    ? "square"
    : artShape(
        sourceLabel(entry.source),
        entry.collection ? "episode" : "media"
      );

export function majorityShape(
  shapes: readonly ArtShape[],
  fallback: ArtShape = "video"
): ArtShape {
  const counts = new Map<ArtShape, number>();
  for (const shape of shapes) counts.set(shape, (counts.get(shape) ?? 0) + 1);
  let best = shapes[0] ?? fallback;
  for (const [shape, count] of counts)
    if (count > (counts.get(best) ?? 0)) best = shape;
  return best;
}
