import { Predicate } from "effect";

import {
  hasOnlySound,
  historyShape,
  providerItemShape,
  savedShape,
  type ArtShape,
} from "@/art-shape";
import { mediaSubtitle } from "@/components/MediaContext";
import {
  collectionSubtitle,
  historyCaption,
  mediaCaption,
  metaLine,
} from "@/media-caption";
import { savedSourceLabel } from "@/saved-source";
import { collectionLabel } from "@/sections/find/collection-label";
import { formatRuntime } from "@/time-format";

import type { ForLaterItem } from "../../../shared/for-later";
import type { SavedPlaylistSummary } from "../../../shared/playlists";
import {
  providerNames,
  soundCloudListUrl,
  spotifyLink,
  type ProviderItem,
} from "../../../shared/providers";
import type { RadioStation } from "../../../shared/radio";
import type { KeptId } from "../../../shared/saved";
import type { HistoryItem } from "../../../shared/viewing";
import type { SavedTab } from "./saved-tabs";

export type KeptItem =
  | { kind: "later"; item: ForLaterItem }
  | { kind: "provider"; item: ProviderItem }
  | { kind: "radio"; item: RadioStation }
  | { kind: "list"; item: SavedPlaylistSummary }
  | { kind: "played"; item: HistoryItem };
export type Kept = KeptItem & { key: string; place: number };
export const savedSorts = ["newest", "name", "shortest"] as const;
export type SavedSort = (typeof savedSorts)[number];

type Facts = {
  title: string;
  meta: string;
  tab: SavedTab;
  shape: ArtShape;
  duration?: number | null;
};

const isChannel = (item: ProviderItem) =>
  item.kind === "channel" ||
  item.provider === "archives" ||
  (item.provider === "spotify" && spotifyLink(item.url)?.kind === "artist") ||
  (item.provider === "soundcloud" &&
    !!soundCloudListUrl(item.url) &&
    !item.url.includes("/sets/"));
const artistLabel = (item: ProviderItem) =>
  item.provider === "archives" ? "Show" : "Artist";

const partOf = /^(?:(?:Season|Stagione) \d+|Puntate|Episodi)$/u;
function wholeName({ title, url, collection }: ProviderItem) {
  if (!partOf.test(title)) return { title };
  const words = /\/(?:titles\/\d+-|programmi\/)(?<slug>[^/]+)/u.exec(url);
  const whole =
    collection?.parent?.title ??
    collection?.title ??
    words?.groups?.slug
      ?.replace(/-/gu, " ")
      .replace(/(?:^|\s)\p{L}/gu, (c) => c.toUpperCase());
  return whole && whole !== title ? { title: whole, part: title } : { title };
}

export function factsOf(kept: KeptItem): Facts {
  switch (kept.kind) {
    case "later": {
      const { item } = kept;
      const caption = mediaCaption(item);
      const source = savedSourceLabel(item);
      return {
        title: caption.title,
        meta: metaLine(
          caption.lead,
          item.creator?.title ?? caption.subtitle,
          source,
          !item.endless &&
            Predicate.isNotNullish(item.duration) &&
            formatRuntime(item.duration)
        ),
        tab:
          item.kind === "radio"
            ? "channels"
            : hasOnlySound(source)
              ? "music"
              : "videos",
        shape: savedShape(item),
        duration: item.endless ? undefined : item.duration,
      };
    }
    case "provider": {
      const { item } = kept;
      const source = providerNames[item.provider];
      const label = collectionLabel(item);
      const type =
        isChannel(item) && label === "List" ? artistLabel(item) : label;
      const whole = wholeName(item);
      return {
        title: whole.title,
        meta: metaLine(
          whole.part,
          source,
          !whole.part && type,
          collectionSubtitle(
            item.subtitle === item.title ? undefined : mediaSubtitle(item),
            label,
            source
          ),
          Predicate.isNotNullish(item.duration) &&
            !item.live &&
            formatRuntime(item.duration)
        ),
        tab: isChannel(item)
          ? "channels"
          : hasOnlySound(source)
            ? "music"
            : "videos",
        shape: providerItemShape(source, item),
        duration: item.duration,
      };
    }
    case "radio":
      return {
        title: kept.item.name,
        meta: metaLine("Radio", kept.item.groupTitle || kept.item.countryCode),
        tab: "channels",
        shape: "square",
      };
    case "list": {
      const { name, source, entryCount, totalDuration } = kept.item;
      return {
        title: name,
        meta: metaLine(
          "List",
          source && providerNames[source.provider],
          `${entryCount} ${entryCount === 1 ? "item" : "items"}`,
          Predicate.isNotNullish(totalDuration) && formatRuntime(totalDuration)
        ),
        tab: "lists",
        shape: "square",
        duration: totalDuration,
      };
    }
    case "played": {
      const { item } = kept;
      const caption = historyCaption(item);
      return {
        title: caption.title,
        meta: metaLine(
          caption.meta,
          Predicate.isNotNullish(item.duration) &&
            (item.position > 0
              ? `${formatRuntime(Math.max(0, item.duration - item.position))} left`
              : formatRuntime(item.duration))
        ),
        tab: "played",
        shape: historyShape(item),
        duration: item.duration,
      };
    }
  }
}

const plain = (text: string) =>
  text.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase();

export function hasWords(text: string, search: string) {
  const within = plain(text);
  return plain(search)
    .split(/\s+/u)
    .every((word) => within.includes(word));
}

export const keptId = (kept: Kept): KeptId | undefined =>
  kept.kind === "played" ? undefined : { kind: kept.kind, id: kept.item.id };

export const isWatched = (kept: KeptItem) =>
  kept.kind === "later" && !!kept.item.watched;

export const isOnHome = (kept: KeptItem) =>
  factsOf(kept).tab !== "channels" &&
  !(kept.kind === "later" && kept.item.endless) &&
  !isWatched(kept);

export function keptFor(
  all: Kept[],
  tab: SavedTab | undefined,
  sort: SavedSort,
  search: string
) {
  const found = all
    .map((kept) => ({ kept, facts: factsOf(kept) }))
    .filter(({ facts }) => {
      if (tab ? facts.tab !== tab : facts.tab === "played") return false;
      return hasWords(`${facts.title} ${facts.meta}`, search);
    });
  if (sort === "name")
    found.sort((a, b) => a.facts.title.localeCompare(b.facts.title));
  if (sort === "shortest")
    found.sort(
      (a, b) =>
        (a.facts.duration ?? Infinity) - (b.facts.duration ?? Infinity) || 0
    );
  found.sort((a, b) => Number(isWatched(a.kept)) - Number(isWatched(b.kept)));
  return found.map(({ kept }) => kept);
}
