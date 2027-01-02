import { Predicate } from "effect";
import { useMemo } from "react";

import { collectionLocation } from "@/detail-navigation";
import { useLatest } from "@/latest";
import { browserActions } from "@/original-page";

import { playOnQuery, type PlayOutput } from "../../../shared/play-on";
import type { Action } from "../../../shared/protocol";
import {
  pageSection,
  providerNames,
  providerShape,
  type ProviderId,
  type ProviderItem,
  type VideoQuality,
} from "../../../shared/providers";
import { collectionLabel } from "./collection-label";
import type {
  SearchHit,
  SharedOnlineCatalogs,
  useSearchAction,
} from "./SearchOnlineResults";

export const isMusicProvider = (provider: ProviderId) =>
  ["bandcamp", "soundcloud", "mixcloud", "spotify", "archives"].includes(
    provider
  );

type Actions = ReturnType<typeof useSearchAction>;
type Play = (
  item: ProviderItem,
  playNow: boolean,
  placement?: "next",
  on?: PlayOutput[],
  fromStart?: boolean
) => void;

const playWith =
  ({
    quality,
    onCommand,
    onQueued,
    actions: { start, action },
  }: {
    quality?: VideoQuality;
    onCommand: (action: Action) => Promise<boolean>;
    onQueued?: () => void;
    actions: Actions;
  }): Play =>
  (item, playNow, placement, on, fromStart) => {
    const send = async (signal: AbortSignal) => {
      const ok = await onCommand({
        type: "enqueueProvider",
        provider: item.provider,
        url: item.url,
        shape: providerShape(item),
        title: item.title,
        thumbnail: item.thumbnail,
        ...(item.collection ? { collection: item.collection } : {}),
        ...(quality ? { quality } : {}),
        playNow,
        ...(fromStart ? { fromStart } : {}),
        ...(placement ? { placement } : {}),
        ...(on ? { outputs: on } : {}),
      });
      if (ok && !signal.aborted) onQueued?.();
      return ok;
    };
    const single =
      item.kind === "media" ? `${item.url} ${playOnQuery(on)}` : undefined;
    if (playNow) void start(single, "Couldn't play", send);
    else void action("Couldn't queue", send);
  };

type Around = {
  provider: ProviderId;
  save: SharedOnlineCatalogs["save"];
  homeVerb: SharedOnlineCatalogs["homeVerb"] | null;
  pageItem?: ProviderItem;
  connected: boolean;
  canPlay: boolean;
  busy: boolean;
  acts: {
    current: {
      play: Play;
      hide: SharedOnlineCatalogs["hide"];
      onOpenCollection: (item: ProviderItem) => void;
    };
  };
};

function waysToPlay(
  item: ProviderItem,
  { provider, canPlay, busy, acts }: Around
) {
  const isList = item.kind !== "media";
  return [
    {
      label: isList ? "Play all" : "Play",
      disabled: !canPlay || (isList && busy),
      run: () => acts.current.play(item, true),
    },
    {
      label: "Play on",
      disabled: !canPlay || busy,
      soundOnly: isMusicProvider(provider),
      playOn: (on: PlayOutput[]) =>
        acts.current.play(item, true, undefined, on),
    },
    {
      label: "Play next",
      disabled: busy,
      run: () => acts.current.play(item, false, "next"),
    },
    {
      label: isList ? "Queue all" : "Queue",
      disabled: busy,
      run: () => acts.current.play(item, false),
    },
  ];
}

function kindOf(provider: ProviderId, { kind, live }: ProviderItem) {
  if (isMusicProvider(provider)) return "Music";
  if (kind !== "media") return "Channels";
  return live ? "Stream" : "Video";
}

function hitOf(item: ProviderItem, around: Around): SearchHit {
  const { provider, save, homeVerb, pageItem, connected, acts } = around;
  const saving = save({ kind: "found", item });
  const label = collectionLabel(item);
  const isMedia = item.kind === "media";
  const isPlayable = isMedia || label === "List" || label === "Album";
  const index = item.collection?.index;
  return {
    id: `${provider}:${item.id}${Predicate.isNullish(index) ? "" : `:${index}`}`,
    url: item.url,
    context: item.collection,
    creator: item.creator,
    source: providerNames[provider],
    title: item.title,
    meta: [item.subtitle, providerNames[provider]].filter(Boolean).join(" · "),
    description: item.description,
    kind: kindOf(provider, item),
    duration: item.duration,
    live: item.live,
    collection: label,
    thumbnail: item.thumbnail,
    images: item.images,
    ...(item.copies ? { copies: item.copies } : {}),
    primary: {
      label: "Open",
      href: collectionLocation(item),
      run: () => acts.current.onOpenCollection(item),
    },
    actions: [
      ...(isPlayable ? waysToPlay(item, around) : []),
      ...(!isMedia && pageSection(item) && !saving.saved ? [] : [saving]),
      ...(isMedia ? [] : (homeVerb?.(item, pageItem) ?? [])),
      ...browserActions(item.url),
      {
        label: "Hide",
        disabled: !connected,
        run: () => void acts.current.hide(item),
      },
    ],
  };
}

const noHits: SearchHit[] = [];

export function useSourceHits({
  items,
  pageItem,
  provider,
  quality,
  connected,
  canPlay,
  catalogs: { save, hide, homeVerb },
  actions,
  onCommand,
  onOpenCollection,
  onQueued,
}: {
  items: ProviderItem[];
  pageItem?: ProviderItem;
  provider: ProviderId;
  quality: VideoQuality;
  connected: boolean;
  canPlay: boolean;
  catalogs: Pick<SharedOnlineCatalogs, "save" | "hide" | "homeVerb">;
  actions: Actions;
  onCommand: (action: Action) => Promise<boolean>;
  onOpenCollection: (item: ProviderItem) => void;
  onQueued?: () => void;
}) {
  const play = playWith({
    quality: isMusicProvider(provider) ? undefined : quality,
    onCommand,
    onQueued,
    actions,
  });
  const acts = useLatest({ play, hide, onOpenCollection });
  const { busy } = actions;
  const hasLists = items.some((item) => item.kind !== "media");
  const verb = hasLists ? homeVerb : null;
  const holder = hasLists ? pageItem : undefined;
  const hits = useMemo(() => {
    const around = {
      provider,
      save,
      homeVerb: verb,
      pageItem: holder,
      connected,
      canPlay,
      busy,
      acts,
    };
    return items.length ? items.map((item) => hitOf(item, around)) : noHits;
  }, [items, provider, save, verb, holder, connected, canPlay, busy, acts]);
  return { play, hits };
}
