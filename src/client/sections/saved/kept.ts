import {
  hasOnlySound,
  historyShape,
  providerItemShape,
  savedShape,
  type ArtShape,
} from "@/art-shape";
import { mediaSubtitle } from "@/components/MediaContext";
import { collectionSubtitle, historyCaption, mediaCaption, metaLine } from "@/media-caption";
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

/** What each of Core's lists holds, and what was played. */
export type KeptItem =
  | { kind: "later"; item: ForLaterItem }
  | { kind: "provider"; item: ProviderItem }
  | { kind: "radio"; item: RadioStation }
  | { kind: "list"; item: SavedPlaylistSummary }
  | { kind: "played"; item: HistoryItem };
/** One thing in Saved, from whichever of Core's lists holds it, and its place in the one order: the lowest is first. */
export type Kept = KeptItem & { key: string; place: number };
export const savedSorts = ["newest", "name", "shortest"] as const;
export type SavedSort = (typeof savedSorts)[number];

type Facts = {
  title: string;
  meta: string;
  /** Where it is filed. */
  tab: SavedTab;
  shape: ArtShape;
  duration?: number | null;
};

// An artist's page is a channel, whatever its source calls it, and so is a station's show; an album or a set is music.
const isChannel = (item: ProviderItem) =>
  item.kind === "channel" ||
  item.provider === "archives" ||
  (item.provider === "spotify" && spotifyLink(item.url)?.kind === "artist") ||
  (item.provider === "soundcloud" && !!soundCloudListUrl(item.url) && !item.url.includes("/sets/"));
const artistLabel = (item: ProviderItem) => (item.provider === "archives" ? "Show" : "Artist");

/** What Saved says about it, and searches and sorts by. */
const partOf = /^(?:(?:Season|Stagione) \d+|Puntate|Episodi)$/;
/** A season or a programme's episodes, saved by themselves, say of what. */
function wholeName({ title, url, collection }: ProviderItem) {
  if (!partOf.test(title)) return { title };
  const slug = /\/titles\/\d+-([^/]+)|\/programmi\/([^/]+)/.exec(url);
  const whole =
    collection?.parent?.title ??
    collection?.title ??
    (slug?.[1] ?? slug?.[2])?.replace(/-/g, " ").replace(/(^|\s)\p{L}/gu, (c) => c.toUpperCase());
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
          !item.endless && item.duration != null && formatRuntime(item.duration),
        ),
        tab: item.kind === "radio" ? "channels" : hasOnlySound(source) ? "music" : "videos",
        shape: savedShape(item),
        duration: item.endless ? undefined : item.duration,
      };
    }
    case "provider": {
      const { item } = kept;
      const source = providerNames[item.provider];
      const label = collectionLabel(item);
      const type = isChannel(item) && label === "List" ? artistLabel(item) : label;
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
            source,
          ),
          item.duration != null && !item.live && formatRuntime(item.duration),
        ),
        tab: isChannel(item) ? "channels" : hasOnlySound(source) ? "music" : "videos",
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
          totalDuration != null && formatRuntime(totalDuration),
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
          item.duration != null &&
            (item.position > 0
              ? `${formatRuntime(Math.max(0, item.duration - item.position))} left`
              : formatRuntime(item.duration)),
        ),
        tab: "played",
        shape: historyShape(item),
        duration: item.duration,
      };
    }
  }
}

const plain = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase();

/** Whether a text has every word of a search, wherever it stands and without its accents. */
export function hasWords(text: string, search: string) {
  const within = plain(text);
  return plain(search)
    .split(/\s+/)
    .every((word) => within.includes(word));
}

/** What Core knows it by in Saved's order; what was only played isn't in it. */
export const keptId = (kept: Kept): KeptId | undefined =>
  kept.kind === "played" ? undefined : { kind: kept.kind, id: kept.item.id };

/** Whether it is a film or video that was seen to the end since it was saved: those stand last. */
export const isWatched = (kept: KeptItem) => kept.kind === "later" && !!kept.item.watched;

/** What Home's Saved row has: what one plays. Channels feed New, and stations lead Live radio. */
export const isOnHome = (kept: KeptItem) =>
  factsOf(kept).tab !== "channels" &&
  !(kept.kind === "later" && kept.item.endless) &&
  !isWatched(kept);

/**
 * What a tab shows, in Saved's order unless `sort` says another. What has no length comes after what has one, and what was
 * watched after everything.
 */
export function keptFor(all: Kept[], tab: SavedTab | undefined, sort: SavedSort, search: string) {
  const found = all
    .map((kept) => ({ kept, facts: factsOf(kept) }))
    .filter(({ facts }) => {
      if (tab ? facts.tab !== tab : facts.tab === "played") return false;
      return hasWords(`${facts.title} ${facts.meta}`, search);
    });
  if (sort === "name") found.sort((a, b) => a.facts.title.localeCompare(b.facts.title));
  if (sort === "shortest")
    found.sort((a, b) => (a.facts.duration ?? Infinity) - (b.facts.duration ?? Infinity) || 0);
  found.sort((a, b) => Number(isWatched(a.kept)) - Number(isWatched(b.kept)));
  return found.map(({ kept }) => kept);
}
