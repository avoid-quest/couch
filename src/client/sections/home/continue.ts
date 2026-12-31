import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { continueQuery } from "@/api/progress";
import { mediaCaption, metaLine } from "@/media-caption";
import { useShell } from "@/sections/shell/shell-context";
import { useSessionGate } from "@/session/session-context";
import { formatRuntime } from "@/time-format";
import { mediaIdentity, providerMediaPage } from "../../../shared/providers";
import { continueShown, type HistoryItem } from "../../../shared/viewing";
import { useKeptOrder } from "./home-rows";

// One programme can be known by each form of its link (a share's ?si=, a moved catalogue).
const identityOf = (url: string) => mediaIdentity(providerMediaPage(url) ?? url) ?? url;

/**
 * What Continue shows. What played when Home opened is the bar's (or Playing now's) to show, so it stays out until it
 * stops; what somebody starts from here keeps its place, so nothing moves under the press.
 */
export function useContinue(enabled: boolean) {
  const { credentials, current } = useShell();
  const { state, connected } = useSessionGate();
  const query = useQuery({ ...continueQuery(credentials), enabled: connected && enabled });
  const playing = (state?.playbacks ?? [])
    .filter((playback) => ["loading", "playing", "paused"].includes(playback.status))
    .map((playback) => playback.mediaId);
  const [playedAtOpen, setPlayedAtOpen] = useState<(string | undefined)[]>();
  if (state && !playedAtOpen) setPlayedAtOpen(playing);
  const held = query.data?.items ?? [];
  const stillPlaying = playing.filter((id) => id && playedAtOpen?.includes(id));
  // What failed here is in the bar too, with why.
  const isInBar = (item: HistoryItem) =>
    stillPlaying.includes(item.mediaId) ||
    (!!current && item.queueEntryId === current.id && state?.player.status === "error");
  const kept = useKeptOrder(
    held.filter((item) => !isInBar(item)),
    (item) => item.mediaId,
    !!state && !query.isPending,
  ).slice(0, continueShown);
  // The same list as long as it says the same, so a volume change elsewhere draws no row.
  const items = useMemo(() => kept, [query.data, kept.map((item) => item.mediaId).join()]);
  // The other rows leave out what Continue holds and what the bar does.
  const key = [...held.map((item) => item.mediaId), ...stillPlaying].join();
  const holds = useMemo(() => {
    const ids = new Set([
      ...held.flatMap((item) => [item.mediaId, item.url && identityOf(item.url)]),
      ...stillPlaying,
    ]);
    return (item: { mediaId?: string; url?: string }) =>
      (!!item.mediaId && ids.has(item.mediaId)) || (!!item.url && ids.has(identityOf(item.url)));
  }, [key]);
  return {
    items,
    holds,
    isPending: enabled && query.isPending,
    error: query.error,
    isKnown: !!query.data,
    retry: query.refetch,
  };
}

/** How much is left; an episode whose turn it is has all of it. */
export const timeLeft = ({ duration, position }: HistoryItem) =>
  duration
    ? `${formatRuntime(Math.max(0, duration - position))}${position > 0 ? " left" : ""}`
    : undefined;
export const howFar = ({ duration, position }: HistoryItem) =>
  duration && position > 0 ? position / duration : undefined;
export const resumeVerb = ({ position }: HistoryItem) => (position > 0 ? "Resume" : "Play");
export const continueCaption = (item: HistoryItem) => {
  const caption = mediaCaption(item);
  return { title: caption.title, meta: metaLine(caption.lead, timeLeft(item)) };
};
