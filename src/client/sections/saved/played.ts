import { mediaCaption, metaLine } from "@/media-caption";
import { identityOf } from "@/sections/home/continue";
import { formatRuntime, formatSeen, language } from "@/time-format";

import { providerForUrl } from "../../../shared/providers";
import { seriesOf } from "../../../shared/series";
import type { HistoryItem } from "../../../shared/viewing";

export type Played = [HistoryItem, ...HistoryItem[]];

const programmeOf = ({ url = "", collection, subtitle }: HistoryItem) =>
  providerForUrl(url) === "raiplay"
    ? (collection?.parent?.title ?? subtitle)?.toLowerCase()
    : undefined;

export function playedOnce(items: HistoryItem[]): Played[] {
  const seen = new Set<string>();
  const groups = new Map<string, Played>();
  for (const item of items) {
    const identity = item.url ? identityOf(item.url) : item.mediaId;
    if (seen.has(identity)) continue;
    seen.add(identity);
    const series =
      programmeOf(item) ??
      seriesOf(item.url ?? "", item.collection) ??
      identity;
    const group = groups.get(series);
    if (group) group.push(item);
    else groups.set(series, [item]);
  }
  return [...groups.values()];
}

const byLatest = (a: HistoryItem, b: HistoryItem) =>
  (b.lastPlayedAt ?? 0) - (a.lastPlayedAt ?? 0);
const midnight = (time: number) => new Date(time).setHours(0, 0, 0, 0);
function stretchOf(at: number, now = Date.now()) {
  const days = Math.round((midnight(now) - midnight(at)) / 86_400_000);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 7) return "Last 7 days";
  if (days < 30) return "Last 30 days";
  return new Date(at).toLocaleDateString(language, {
    month: "long",
    year: "numeric",
  });
}

export function playedCaption([item, ...more]: Played, stretch?: string) {
  const { title, lead } = mediaCaption(item);
  const left =
    !item.watched && item.position > 0 && item.duration
      ? `${formatRuntime(item.duration - item.position)} left`
      : stretch &&
          item.lastPlayedAt &&
          !["Today", "Yesterday"].includes(stretch)
        ? formatSeen(item.lastPlayedAt)
        : undefined;
  if (lead) {
    const episodes = [item, ...more]
      .map(
        ({ title: name }) =>
          /^S(?<season>\d+)E(?<episode>\d+)/u.exec(name)?.groups
      )
      .filter((found) => !!found)
      .map(({ season, episode }) => ({
        season: Number(season),
        episode: Number(episode),
      }))
      .toSorted((a, b) => a.season - b.season || a.episode - b.episode);
    const said = episodes.map(({ season, episode }, index) =>
      season === episodes[index - 1]?.season
        ? `E${episode}`
        : `S${season} E${episode}`
    );
    return {
      title,
      meta: metaLine(more.length ? said.join(", ") : lead, left),
    };
  }
  const whole = item.subtitle;
  if (whole && title.toLowerCase().startsWith(`${whole.toLowerCase()} - `))
    return {
      title: whole,
      meta: metaLine(
        more.length
          ? `${more.length + 1} episodes`
          : title.slice(whole.length + 3),
        left
      ),
    };
  const series = item.collection?.parent ?? item.collection;
  if (more.length && series)
    return {
      title: series.title,
      meta: metaLine(`${more.length + 1} episodes`, left),
    };
  return {
    title,
    meta: metaLine(
      item.creator?.title ?? item.collection?.title ?? item.sourceLabel,
      left
    ),
  };
}

export function playedIn(items: HistoryItem[], now = Date.now()) {
  const once = playedOnce(items).flat().toSorted(byLatest);
  const stretches = new Map<string, HistoryItem[]>();
  for (const item of once) {
    const stretch = stretchOf(item.lastPlayedAt ?? 0, now);
    stretches.set(stretch, [...(stretches.get(stretch) ?? []), item]);
  }
  return [...stretches].map(([stretch, all]) => ({
    stretch,
    played: playedOnce(all),
  }));
}
