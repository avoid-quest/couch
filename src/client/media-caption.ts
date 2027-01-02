import { Predicate } from "effect";

import { formatDay } from "@/time-format";

import {
  episodeSeries,
  episodeTitle,
  type MediaCollection,
} from "../shared/media";
import type { HistoryItem } from "../shared/viewing";

export function mediaCaption({
  title,
  subtitle,
  collection,
}: {
  title: string;
  subtitle?: string;
  collection?: MediaCollection;
}): { title: string; lead?: string; subtitle?: string } {
  const episode = episodeTitle.exec(title);
  const series = episodeSeries({ title, subtitle, collection });
  if (!episode || !series) return { title, subtitle };
  return {
    title: series,
    lead: [`S${Number(episode[1])} E${Number(episode[2])}`, episode[3]]
      .filter(Boolean)
      .join(", "),
    subtitle: subtitle === series ? undefined : subtitle,
  };
}

export const historyCaption = (item: HistoryItem) => {
  const caption = mediaCaption(item);
  return {
    title: caption.title,
    meta: metaLine(
      caption.lead,
      item.creator?.title === caption.subtitle ? undefined : caption.subtitle,
      item.sourceLabel
    ),
  };
};
export const metaLine = (...parts: (string | false | null | undefined)[]) =>
  [
    ...new Set(
      parts
        .flatMap((part) => (part ? part.split(" · ") : []))
        .map((part) => part.replace(/\b\d{4}-\d{2}-\d{2}\b/gu, formatDay))
        .map((part) => part.trim())
        .filter(Boolean)
    ),
  ].join(", ");

export function collectionSubtitle(
  subtitle: string | undefined,
  type: string | undefined,
  source: string
) {
  if (!type || !["StreamingCommunity", "AnimeUnity"].includes(source))
    return subtitle;
  return subtitle
    ?.split(" · ")
    .filter((part) => {
      const label = part.trim().toLowerCase();
      return label !== type.toLowerCase();
    })
    .join(" · ");
}

const address = /(?:https?:\/\/|www\.)[^\s<>"]+/giu;
const label = /(?:^|\s)(?:[^\s:]+\s+){0,3}[^\s:]+:\s*$/u;
const words = (text: string) =>
  text.split(/\s+/u).filter((word) => /[\p{L}\p{N}]/u.test(word)).length;
export const withoutUrls = (text?: string | null) =>
  (text ?? "")
    .split("\n")
    .flatMap((line) => {
      const found = line.match(address);
      if (!found) return [line];
      const first = line.search(address);
      const head = line.slice(0, first).replace(label, "");
      const rest = (
        found.length > 1
          ? head
          : `${head} ${line.slice(first).replace(address, "")}`
      )
        .replace(/\s+/gu, " ")
        .trim();
      return words(rest) > 3 ? [rest] : [];
    })
    .join("\n")
    .replace(/\n{3,}/gu, "\n\n")
    .trim();

const channelTab =
  /\s+[-–]\s+(?:Videos|Shorts|Live|Streams|Playlists|Podcasts|Releases|Courses|Home|Featured|Community)$/u;
export const pageTitle = (title: string) => title.replace(channelTab, "");
export const isChannelTab = (title: string) => channelTab.test(title);

export function episodeRow(title: string): { title: string; lead?: string } {
  const episode = episodeTitle.exec(title);
  if (!episode) return { title };
  const short = `S${Number(episode[1])} E${Number(episode[2])}`;
  return episode[3] ? { title: episode[3], lead: short } : { title: short };
}

export function episodeLabel({
  title,
  collection,
}: {
  title: string;
  collection?: MediaCollection | null;
}) {
  const episode = episodeTitle.exec(title);
  if (episode) return `S${Number(episode[1])} E${Number(episode[2])}`;
  const season = collection?.title.match(
    /\b(?:Season|Stagione)\s+(?<number>\d{1,3})\b/iu
  )?.groups?.number;
  return season && Predicate.isNotNullish(collection?.index)
    ? `S${Number(season)} E${collection.index + 1}`
    : undefined;
}
