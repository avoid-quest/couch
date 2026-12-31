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
import { collectionLabel } from "@/sections/find/SearchOnlineResults";
import { formatDuration, formatRuntime } from "@/time-format";
import type { ForLaterItem } from "../../../shared/for-later";
import type { SavedPlaylistSummary } from "../../../shared/playlists";
import {
  providerNames,
  soundCloudListUrl,
  spotifyLink,
  type ProviderItem,
} from "../../../shared/providers";
import type { RadioStation } from "../../../shared/radio";
import type { HistoryItem } from "../../../shared/viewing";
import type { SavedTab } from "./saved-tabs";

/** One thing in Saved, from whichever of Core's lists holds it, with when it came there. */
export type Kept = { key: string; at?: number } & (
  | { kind: "later"; item: ForLaterItem }
  | { kind: "provider"; item: ProviderItem }
  | { kind: "radio"; item: RadioStation }
  | { kind: "list"; item: SavedPlaylistSummary }
  | { kind: "played"; item: HistoryItem }
);
export const savedSorts = ["newest", "name", "shortest", "own"] as const;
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
export function factsOf(kept: Kept): Facts {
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
      return {
        title: item.title,
        meta: metaLine(
          source,
          type,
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
              ? `${formatDuration(Math.max(0, item.duration - item.position))} left`
              : formatDuration(item.duration)),
        ),
        tab: "played",
        shape: historyShape(item),
        duration: item.duration,
      };
    }
  }
}

const plain = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase();

/** What a tab shows: of a search every word, wherever it stands. What has no time or length comes last, as it was. */
export function keptFor(all: Kept[], tab: SavedTab | undefined, sort: SavedSort, search: string) {
  const words = plain(search).split(/\s+/).filter(Boolean);
  const found = all
    .map((kept) => ({ kept, facts: factsOf(kept) }))
    .filter(({ facts }) => {
      if (tab ? facts.tab !== tab : facts.tab === "played") return false;
      const text = plain(`${facts.title} ${facts.meta}`);
      return words.every((word) => text.includes(word));
    });
  if (sort === "name") found.sort((a, b) => a.facts.title.localeCompare(b.facts.title));
  if (sort === "newest") found.sort((a, b) => (b.kept.at ?? 0) - (a.kept.at ?? 0));
  if (sort === "shortest")
    found.sort((a, b) => (a.facts.duration ?? Infinity) - (b.facts.duration ?? Infinity) || 0);
  return found.map(({ kept }) => kept);
}
