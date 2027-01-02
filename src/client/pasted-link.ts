import { useQuery } from "@tanstack/react-query";
import { useCallback } from "react";

import { type ApiCredentials, unpaired } from "@/api/client";
import { providerPageQuery, type ProviderSearchPage } from "@/api/providers";
import { radioSearchQuery } from "@/api/radio";
import { hasOnlySound } from "@/art-shape";
import type { MenuAction } from "@/components/RowMenu";
import { useLatest } from "@/latest";
import { createId } from "@/session/session";
import { useOptionalSessionGate } from "@/session/session-context";
import { language } from "@/time-format";
import { loading, notice } from "@/toasts";

import { onStationSite } from "../shared/archives";
import { isMediaFileUrl } from "../shared/media";
import type { PlayOutput } from "../shared/play-on";
import type { Action, VideoQuality } from "../shared/protocol";
import {
  liveOnPage,
  pastedPage,
  providerNames,
  twitchChannelLogin,
  type LinkTarget,
  type ProviderId,
} from "../shared/providers";
import { until } from "./until";

const queueLimit = 500;
const loadingDelay = 400;
export type LinkVerb = "play" | "queue" | "next";

const titled: ProviderId[] = [
  "archives",
  "mixcloud",
  "spotify",
  "youtube",
  "raiplay",
  "twitch",
];
const hasList = (target?: LinkTarget) =>
  target?.shape === "playlist" ||
  target?.shape === "page" ||
  (target?.shape === "atom" && titled.includes(target.provider));

function countIn(page?: ProviderSearchPage) {
  if (!page || page.count !== undefined) return page?.count;
  return page.nextCursor
    ? undefined
    : page.items.filter((item) => item.kind === "media").length;
}

export function usePastedList(
  credentials: ApiCredentials | null | undefined,
  url: string,
  target: LinkTarget | undefined
) {
  const page = useQuery({
    ...providerPageQuery(
      credentials ?? unpaired,
      target?.provider ?? "youtube",
      {
        url: pastedPage(url, target),
      }
    ),
    enabled: !!credentials && hasList(target),
  }).data;
  const queued = useOptionalSessionGate()?.state?.queue.length ?? 0;
  return {
    url: page?.item?.url,
    title: page?.title,
    count: countIn(page),
    queued,
  };
}

export function useLinkStation(
  credentials: ApiCredentials | null | undefined,
  url: string,
  target: LinkTarget | undefined
) {
  const station = target?.shape === "station";
  const stations = useQuery({
    ...radioSearchQuery(credentials ?? unpaired, "avoid radio", ""),
    enabled: !!credentials && station,
  });
  if (!station || (!stations.data && !stations.isError)) return;
  return (
    stations.data?.stations.find((radio) =>
      [radio.url, radio.logoUrl].some(
        (address) => address && onStationSite(url, address)
      )
    ) ?? null
  );
}

export const linkPlays = (
  target: LinkTarget | undefined,
  live?: boolean | null
) =>
  !(
    target?.shape === "page" &&
    ["archives", "bandcamp", "mixcloud", "soundcloud"].includes(target.provider)
  ) &&
  target?.shape !== "station" &&
  live !== false &&
  live !== null;

export function useChannelLive(
  credentials: ApiCredentials | null | undefined,
  url: string,
  target: LinkTarget | undefined
) {
  const channel = target?.provider === "twitch" && !!twitchChannelLogin(url);
  const query = useQuery({
    ...providerPageQuery(credentials ?? unpaired, "twitch", {
      url,
    }),
    enabled: !!credentials && channel,
    staleTime: 0,
    refetchOnWindowFocus: true,
  });
  if (!channel || query.isError) return;
  return query.data ? liveOnPage(query.data) : credentials ? null : undefined;
}

export const listLabel = (verb: "Play all" | "Queue all", count?: number) =>
  count === undefined ? verb : `${verb} (${count.toLocaleString(language)})`;
export function listLimit(count?: number, queued = 0) {
  const room = Math.max(0, Math.min(queueLimit, queueLimit - queued));
  return count !== undefined && count > room ? `first ${room}` : undefined;
}

export function linkAction(
  url: string,
  target: LinkTarget | undefined,
  verb: LinkVerb,
  quality: VideoQuality,
  list: { title?: string; count?: number; queued?: number } = {},
  on?: PlayOutput[]
): Action {
  const how = {
    ...(verb === "play" ? { playNow: true } : {}),
    ...(verb === "next" ? { placement: "next" as const } : {}),
    ...(on ? { outputs: on } : {}),
  };
  if (!target && isMediaFileUrl(url)) {
    const { hostname, pathname } = new URL(url);
    return {
      type: "enqueue",
      entry: {
        id: createId(),
        title: (hostname + pathname).slice(0, 200),
        source: url,
      },
      ...how,
    };
  }
  if (target?.shape !== "playlist")
    return { type: "enqueueWeb", entryId: createId(), url, quality, ...how };
  const limit = listLimit(list.count, verb === "play" ? 0 : list.queued);
  const title =
    list.title && (limit ? `the ${limit} of ${list.title}` : list.title);
  return {
    type: "enqueueProvider",
    provider: target.provider,
    url,
    shape: "playlist",
    quality,
    ...(verb !== "play" && title ? { title: title.slice(0, 200) } : {}),
    ...how,
  };
}

export const linkWays = (
  target: LinkTarget | undefined,
  send: (verb: LinkVerb, on?: PlayOutput[]) => void,
  {
    disabled,
    canPlay,
    whole,
  }: { disabled: boolean; canPlay: boolean; whole?: boolean }
): MenuAction[] => [
  {
    label: "Play on",
    disabled: disabled || !canPlay,
    soundOnly: !!target && hasOnlySound(providerNames[target.provider]),
    playOn: (on) => send("play", on),
  },
  { label: "Play next", disabled, run: () => send("next") },
  {
    label: whole ? "Queue all" : "Queue",
    disabled,
    run: () => send("queue"),
  },
];

export const listUnit = (provider: ProviderId, count: number) => {
  const unit = ["archives", "mixcloud"].includes(provider)
    ? "episode"
    : ["youtube", "twitch", "raiplay"].includes(provider)
      ? "video"
      : "track";
  return `${count.toLocaleString(language)} ${unit}${count === 1 ? "" : "s"}`;
};

export function useListCommand(
  run: ((action: Action) => Promise<boolean>) | undefined
) {
  const autoplay = useOptionalSessionGate()?.state?.autoplay;
  const latest = useLatest(autoplay);
  return useCallback(
    async (action: Action, list: { count?: number }) => {
      if (!run) return false;
      if (action.type !== "enqueueProvider" || action.shape !== "playlist")
        return run(action);
      let isOver: (() => void) | undefined;
      const telling = setTimeout(() => {
        isOver = loading();
      }, loadingDelay);
      const ok = await run(action).finally(() => clearTimeout(telling));
      const answered = latest.current;
      let tries = 0;
      await until(
        () => !ok || latest.current !== answered || tries++ >= 10 || undefined,
        25
      );
      const total = latest.current?.total;
      const loaded = total !== undefined && total + 1;
      const shown =
        list.count !== undefined && Math.min(list.count, queueLimit);
      if (ok && action.playNow && loaded && shown && loaded < shown)
        notice(
          `Playing ${loaded.toLocaleString(language)} of ${listUnit(action.provider, shown)}`,
          "Some couldn't be read"
        );
      isOver?.();
      return ok;
    },
    [run, latest]
  );
}
