import { relatedLinks } from "@/components/MediaContext";
import { shareSign } from "@/components/share-sign";
import { mediaCaption } from "@/media-caption";
import { useStationShow } from "@/sections/home/on-air";
import { useShell } from "@/sections/shell/shell-context";
import { useSessionGate } from "@/session/session-context";

import type { LiveSource } from "../../../shared/live-input";

type Current = NonNullable<ReturnType<typeof useShell>["current"]>;

function ownSubtitle({ creator, collection, subtitle }: Current) {
  const isLinked = relatedLinks({ creator, collection }).links.length > 0;
  return isLinked ? undefined : subtitle;
}

function artworkOf(
  show: ReturnType<typeof useStationShow>,
  current: Current | undefined,
  shares: readonly LiveSource[] = []
) {
  if (show?.artworkUrl)
    return {
      thumbnail: show.artworkUrl,
      images: show.images,
      title: show.title,
    };
  const share = shares.find((source) => source.id === current?.liveSourceId);
  return {
    thumbnail: current?.thumbnail,
    images: current?.images,
    title: current?.title ?? "",
    sign: share && shareSign(share),
  };
}

export function useWhatPlays() {
  const { current } = useShell();
  const { state } = useSessionGate();
  const show = useStationShow();
  const caption = current && mediaCaption(current);
  const episode = show ? undefined : caption?.lead;
  const isNamed = !!show || !!episode;
  return {
    show,
    title: show?.title || caption?.title,
    episode,
    byline: current && !isNamed ? ownSubtitle(current) : undefined,
    artwork: artworkOf(show, current, state?.liveSources),
    station:
      show && current?.source.startsWith("radio:")
        ? { id: current.source.slice(6), title: current.title }
        : undefined,
  };
}
