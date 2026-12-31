import { useCallback, useLayoutEffect, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { providerPageQuery } from "@/api/providers";
import { radioSearchQuery } from "@/api/radio";
import type { ApiCredentials } from "@/api/client";
import { hasOnlySound } from "@/art-shape";
import { createId } from "@/session/session";
import { useOptionalSessionGate } from "@/session/session-context";
import { dismiss, notice, pendingNotice } from "@/toasts";
import type { Action, VideoQuality } from "../shared/protocol";
import { onStationSite } from "../shared/archives";
import { isMediaFileUrl } from "../shared/media";
import {
  liveOnPage,
  pastedPage,
  providerNames,
  twitchChannelLogin,
  type LinkTarget,
  type ProviderId,
} from "../shared/providers";
import type { PlayOutput } from "../shared/play-on";
import type { MenuAction } from "@/components/RowMenu";

// Couch's queue limit: a longer list queues its first 500.
const queueLimit = 500;
// A list Core answers sooner than this starts without a loading notice flashing first.
const loadingDelay = 400;
export type LinkVerb = "play" | "queue" | "next";

// What a pasted link plays is named by its own page: an episode, a mix, a song or a video.
const titled: ProviderId[] = ["archives", "mixcloud", "spotify", "youtube", "raiplay", "twitch"];
/**
 * A pasted list, as Play all and its count read it: the list's own page, which Open shows too. The count is the list's
 * length when its source says or the page holds all of it, else unknown. A single episode, mix, song or video, or a
 * page (a channel, a programme), gives its title.
 */
export function usePastedList(
  credentials: ApiCredentials | null | undefined,
  url: string,
  target: LinkTarget | undefined,
) {
  const page = useQuery({
    ...providerPageQuery(credentials ?? { origin: "", token: "" }, target?.provider ?? "youtube", {
      url: pastedPage(url, target),
    }),
    enabled:
      !!credentials &&
      (target?.shape === "playlist" ||
        target?.shape === "page" ||
        (target?.shape === "atom" && titled.includes(target.provider))),
  }).data;
  const count =
    page?.count ??
    (page && !page.nextCursor
      ? page.items.filter((item) => item.kind === "media").length
      : undefined);
  // Queue all can add only what Up next has room for.
  const queued = useOptionalSessionGate()?.state?.queue.length ?? 0;
  return { url: page?.item?.url, title: page?.title, count, queued };
}

/**
 * The avoid radio station a pasted station's page plays, as Home does: the one whose stream or logo is on its site; null
 * once the list holds none or can't be read.
 */
export function useLinkStation(
  credentials: ApiCredentials | null | undefined,
  url: string,
  target: LinkTarget | undefined,
) {
  const station = target?.shape === "station";
  const stations = useQuery({
    ...radioSearchQuery(credentials ?? { origin: "", token: "" }, "avoid radio", ""),
    enabled: !!credentials && station,
  });
  if (!station || (!stations.data && !stations.isError)) return;
  return (
    stations.data?.stations.find((radio) =>
      [radio.url, radio.logoUrl].some((address) => address && onStationSite(url, address)),
    ) ?? null
  );
}

/**
 * Whether a pasted link's page plays as itself: a Twitch channel does while it is live (`live`, useChannelLive), not
 * while it is offline or Couch is still asking; a music source's page of lists only opens, and a station's page plays its
 * station instead.
 */
export const linkPlays = (target: LinkTarget | undefined, live?: boolean | null) =>
  !(
    target?.shape === "page" &&
    ["archives", "bandcamp", "mixcloud", "soundcloud"].includes(target.provider)
  ) &&
  target?.shape !== "station" &&
  live !== false &&
  live !== null;

/**
 * Whether a pasted Twitch channel is live now, from its page: null while Couch asks, undefined for any other link or when
 * the page can't be read (the channel then plays as before).
 */
export function useChannelLive(
  credentials: ApiCredentials | null | undefined,
  url: string,
  target: LinkTarget | undefined,
) {
  const channel = target?.provider === "twitch" && !!twitchChannelLogin(url);
  // Read again whenever the link shows again or the window comes back, so a channel that started or stopped streaming
  // meanwhile says so.
  const query = useQuery({
    ...providerPageQuery(credentials ?? { origin: "", token: "" }, "twitch", { url }),
    enabled: !!credentials && channel,
    staleTime: 0,
    refetchOnWindowFocus: true,
  });
  if (!channel || query.isError) return;
  return query.data ? liveOnPage(query.data) : credentials ? null : undefined;
}

/** "Play all (12)"; over the queue limit, "Play all (4,626)" with the note that the first 500 go. */
export const listLabel = (verb: "Play all" | "Queue all", count?: number) =>
  count === undefined ? verb : `${verb} (${count.toLocaleString()})`;
/** Play all keeps up to 500 to follow; Queue all and Play next add what Up next (`queued` long) has room for. */
export function listLimit(count?: number, queued = 0) {
  const room = Math.max(0, Math.min(queueLimit, queueLimit - queued));
  return count !== undefined && count > room ? `first ${room}` : undefined;
}

/** A pasted link's verb: a list loads and queues whole (Play all plays its first and keeps the rest to follow). */
export function linkAction(
  url: string,
  target: LinkTarget | undefined,
  verb: LinkVerb,
  quality: VideoQuality,
  list: { title?: string; count?: number; queued?: number } = {},
  on?: PlayOutput[],
): Action {
  const how = {
    ...(verb === "play" ? { playNow: true } : {}),
    ...(verb === "next" ? { placement: "next" as const } : {}),
    ...(on ? { outputs: on } : {}),
  };
  // A file of media on a site Couch doesn't know plays as itself; any other page goes through its page.
  if (!target && isMediaFileUrl(url)) {
    const { hostname, pathname } = new URL(url);
    return {
      type: "enqueue",
      entry: { id: createId(), title: (hostname + pathname).slice(0, 200), source: url },
      ...how,
    };
  }
  if (target?.shape !== "playlist")
    return { type: "enqueueWeb", entryId: createId(), url, quality, ...how };
  const limit = listLimit(list.count, verb === "play" ? 0 : list.queued);
  const title = list.title && (limit ? `the ${limit} of ${list.title}` : list.title);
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

/** The other ways to play a pasted link, sent as its verbs. */
export const linkWays = (
  target: LinkTarget | undefined,
  send: (verb: LinkVerb, on?: PlayOutput[]) => Promise<void>,
  { disabled, canPlay, whole }: { disabled: boolean; canPlay: boolean; whole?: boolean },
): MenuAction[] => [
  {
    label: "Play on",
    disabled: disabled || !canPlay,
    soundOnly: !!target && hasOnlySound(providerNames[target.provider]),
    playOn: (on) => void send("play", on),
  },
  { label: "Play next", disabled, run: () => void send("next") },
  { label: whole ? "Queue all" : "Queue", disabled, run: () => void send("queue") },
];

/** What a list holds, by its source: radio shows' episodes, videos, else tracks. */
export const listUnit = (provider: ProviderId, count: number) => {
  const unit = ["archives", "mixcloud"].includes(provider)
    ? "episode"
    : ["youtube", "twitch", "raiplay"].includes(provider)
      ? "video"
      : "track";
  return `${count.toLocaleString()} ${unit}${count === 1 ? "" : "s"}`;
};

/**
 * A pasted list's verb, which can take half a minute while its source loads: "Loading Baile Funk…" shows unless Core
 * answers within `loadingDelay`, and goes when it does. When Play all keeps fewer than the count the list showed, a notice says how many it plays.
 */
export function useListCommand(run: ((action: Action) => Promise<boolean>) | undefined) {
  const autoplay = useOptionalSessionGate()?.state?.autoplay;
  const latest = useRef(autoplay);
  useLayoutEffect(() => {
    latest.current = autoplay;
  });
  return useCallback(
    async (action: Action, list: { title?: string; count?: number }, name: string) => {
      if (!run) return false;
      if (action.type !== "enqueueProvider" || action.shape !== "playlist") return run(action);
      let showedLoading = false;
      const loading = setTimeout(() => {
        showedLoading = true;
        pendingNotice(`Loading ${list.title ?? name}…`);
      }, loadingDelay);
      const ok = await run(action).finally(() => clearTimeout(loading));
      // The snapshot with the list's Autoplay can render just after the reply.
      const answered = latest.current;
      for (let tries = 0; ok && latest.current === answered && tries < 10; tries++)
        await new Promise((resolve) => setTimeout(resolve, 25));
      const total = latest.current?.total;
      const loaded = total !== undefined && total + 1;
      const shown = list.count !== undefined && Math.min(list.count, queueLimit);
      if (ok && action.playNow && loaded && shown && loaded < shown)
        notice(
          `Playing ${loaded.toLocaleString()} of ${listUnit(action.provider, shown)}, some couldn't be read`,
        );
      // A notice from something else stays when this answered before its own showed.
      else if (showedLoading) dismiss("notice");
      return ok;
    },
    [run],
  );
}
