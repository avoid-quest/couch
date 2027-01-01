import { useQuery } from "@tanstack/react-query";
import { Predicate } from "effect";
import { useCallback, useMemo, useState } from "react";

import { continueQuery } from "@/api/progress";
import { mediaCaption, metaLine } from "@/media-caption";
import { useShell } from "@/sections/shell/shell-context";
import { useSessionGate } from "@/session/session-context";
import { formatRuntime } from "@/time-format";

import { mediaIdentity, providerMediaPage } from "../../../shared/providers";
import { continueShown, type HistoryItem } from "../../../shared/viewing";
import { useKeptOrder } from "./home-rows";

export const identityOf = (url: string) =>
  mediaIdentity(providerMediaPage(url) ?? url) ?? url;
const emptyItems: HistoryItem[] = [];
const mediaIdOf = ({ mediaId }: HistoryItem) => mediaId;

type SelectedContinue = {
  heldIds: string[];
  heldUrls: string[];
  visible: HistoryItem[];
};

export function useContinue(enabled: boolean) {
  const { credentials, current } = useShell();
  const { state, connected } = useSessionGate();
  const playing = (state?.playbacks ?? [])
    .filter((playback) =>
      ["loading", "playing", "paused"].includes(playback.status)
    )
    .flatMap(({ mediaId }) => (mediaId ? [mediaId] : []));
  const [playedAtOpen, setPlayedAtOpen] = useState<string[]>();
  if (state && !playedAtOpen) setPlayedAtOpen(playing);
  const stillPlayingKey = playing
    .filter((id) => playedAtOpen?.includes(id))
    .join("\0");
  const stillPlaying = useMemo(
    () => (stillPlayingKey ? stillPlayingKey.split("\0") : []),
    [stillPlayingKey]
  );
  const erroredCurrentId =
    state?.player.status === "error" ? current?.id : undefined;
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
    [stillPlaying, erroredCurrentId]
  );
  const query = useQuery({
    ...continueQuery(credentials),
    enabled: connected && enabled,
    select,
  });
  const visible = query.data?.visible ?? emptyItems;
  const kept = useKeptOrder(visible, mediaIdOf, !!state && !query.isPending);
  const items = useMemo(() => kept.slice(0, continueShown), [kept]);
  const heldIds = query.data?.heldIds;
  const heldUrls = query.data?.heldUrls;
  const holds = useMemo(() => {
    const ids = new Set([
      ...(heldIds ?? []),
      ...(heldUrls ?? []).map(identityOf),
      ...stillPlaying,
    ]);
    return (item: { mediaId?: string; url?: string }) =>
      (!!item.mediaId && ids.has(item.mediaId)) ||
      (!!item.url && ids.has(identityOf(item.url)));
  }, [heldIds, heldUrls, stillPlaying]);
  return {
    items,
    holds,
    isPending: enabled && query.isPending,
    error: query.error,
    isKnown: !!query.data,
    retry: query.refetch,
  };
}

export const timeLeft = ({ duration, position, lastPlayedAt }: HistoryItem) => {
  if (Predicate.isNullish(lastPlayedAt)) return "next episode";
  if (!duration) return undefined;
  return `${formatRuntime(Math.max(0, duration - position))}${position > 0 ? " left" : ""}`;
};
export const howFar = ({ duration, position }: HistoryItem) =>
  duration && position > 0 ? position / duration : undefined;
export const resumeVerb = ({ position }: HistoryItem) =>
  position > 0 ? "Continue" : "Play";
export const continueCaption = (item: HistoryItem) => {
  const caption = mediaCaption(item);
  return { title: caption.title, meta: metaLine(caption.lead, timeLeft(item)) };
};
