import { useCallback, useMemo, useState } from "react";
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
export const identityOf = (url: string) => mediaIdentity(providerMediaPage(url) ?? url) ?? url;
const emptyItems: HistoryItem[] = [];

type SelectedContinue = {
  heldIds: string[];
  heldUrls: string[];
  visible: HistoryItem[];
};

/**
 * What Continue shows. What played when Home opened is the bar's (or Playing now's) to show, so it stays out until it
 * stops; what somebody starts from here keeps its place, so nothing moves under the press.
 */
export function useContinue(enabled: boolean) {
  const { credentials, current } = useShell();
  const { state, connected } = useSessionGate();
  const playing = (state?.playbacks ?? [])
    .filter((playback) => ["loading", "playing", "paused"].includes(playback.status))
    .map((playback) => playback.mediaId);
  const [playedAtOpen, setPlayedAtOpen] = useState<(string | undefined)[]>();
  if (state && !playedAtOpen) setPlayedAtOpen(playing);
  const stillPlaying = useMemo(
    () =>
      (state?.playbacks ?? [])
        .filter((playback) => ["loading", "playing", "paused"].includes(playback.status))
        .map((playback) => playback.mediaId)
        .filter((id): id is string => !!id && !!playedAtOpen?.includes(id)),
    [state?.playbacks, playedAtOpen],
  );
  const erroredCurrentId = state?.player.status === "error" ? current?.id : undefined;
  // Filter hidden playing items inside select so Query's structural sharing skips re-rendering Home when only the
  // playing item's progress changed.
  const select = useCallback(
    (data: { items: HistoryItem[] }): SelectedContinue => {
      const inBar = new Set(stillPlaying);
      const heldIds: string[] = [];
      const heldUrls: string[] = [];
      const visible: HistoryItem[] = [];
      for (const item of data.items) {
        heldIds.push(item.mediaId);
        if (item.url) heldUrls.push(item.url);
        if (
          !inBar.has(item.mediaId) &&
          !(erroredCurrentId && item.queueEntryId === erroredCurrentId)
        ) {
          visible.push(item);
        }
      }
      return { heldIds, heldUrls, visible };
    },
    [stillPlaying, erroredCurrentId],
  );
  const query = useQuery({
    ...continueQuery(credentials),
    enabled: connected && enabled,
    select,
  });
  const visible = query.data?.visible ?? emptyItems;
  const kept = useKeptOrder(visible, (item) => item.mediaId, !!state && !query.isPending).slice(
    0,
    continueShown,
  );
  // The same list as long as it says the same, so a volume change elsewhere draws no row.
  const items = useMemo(() => kept, [visible, kept.map((item) => item.mediaId).join()]);
  // The other rows leave out what Continue holds and what the bar does.
  const heldIds = query.data?.heldIds;
  const heldUrls = query.data?.heldUrls;
  const key = [...(heldIds ?? []), ...stillPlaying].join();
  const holds = useMemo(() => {
    const ids = new Set([...(heldIds ?? []), ...(heldUrls ?? []).map(identityOf), ...stillPlaying]);
    return (item: { mediaId?: string; url?: string }) =>
      (!!item.mediaId && ids.has(item.mediaId)) || (!!item.url && ids.has(identityOf(item.url)));
  }, [key, heldUrls]);
  return {
    items,
    holds,
    isPending: enabled && query.isPending,
    error: query.error,
    isKnown: !!query.data,
    retry: query.refetch,
  };
}

/** How much is left; an episode that Core has wait there, since the one before was seen to its end, is the next. */
export const timeLeft = ({ duration, position, lastPlayedAt }: HistoryItem) => {
  if (lastPlayedAt == null) return "next episode";
  if (!duration) return undefined;
  return `${formatRuntime(Math.max(0, duration - position))}${position > 0 ? " left" : ""}`;
};
export const howFar = ({ duration, position }: HistoryItem) =>
  duration && position > 0 ? position / duration : undefined;
export const resumeVerb = ({ position }: HistoryItem) => (position > 0 ? "Continue" : "Play");
export const continueCaption = (item: HistoryItem) => {
  const caption = mediaCaption(item);
  return { title: caption.title, meta: metaLine(caption.lead, timeLeft(item)) };
};
