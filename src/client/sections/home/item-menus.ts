import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiSend } from "@/api/client";
import { forLaterQuery } from "@/api/for-later";
import { useHidden } from "@/api/hidden";
import { providerFavoritesQuery } from "@/api/providers";
import { hasOnlySound } from "@/art-shape";
import { FROM_START, usePlayOn } from "@/components/PlayOn";
import type { MenuAction } from "@/components/RowMenu";
import { itemLocation, useDetailNavigation } from "@/detail-navigation";
import { browserActions } from "@/original-page";
import { useQueuePlayed } from "@/sections/saved/queue-played";
import { useRemovals } from "@/sections/saved/removals";
import { useShell } from "@/sections/shell/shell-context";
import { useSessionGate } from "@/session/session-context";
import { failed } from "@/toasts";
import type { PlayOutput } from "../../../shared/play-on";
import { providerNames, type ProviderItem } from "../../../shared/providers";
import type { HistoryItem } from "../../../shared/viewing";
import { resumeVerb } from "./continue";

// A tile's menu holds its Details' verbs, and Details itself where the press plays.

/** What one can do with something played before: `resume` is its press in Continue, and `menu` the rest. */
export function useHistoryActions() {
  const shell = useShell();
  const { credentials, available } = shell;
  const { connected } = useSessionGate();
  const { play } = usePlayOn();
  const details = useDetailNavigation();
  const removals = useRemovals(credentials);
  const queuePlayed = useQueuePlayed(credentials);
  const start = useMutation({
    mutationFn: ({
      item,
      fromStart,
      on,
    }: {
      item: HistoryItem;
      fromStart: boolean;
      on?: PlayOutput[];
    }) => play((on) => shell.playHistory(item, { fromStart, on }), on),
  });
  const canPlay = (item: HistoryItem) =>
    available && !start.isPending && !!(item.playable || item.queueEntryId);
  const resume = (item: HistoryItem, on?: PlayOutput[]) =>
    start.mutate({ item, fromStart: item.position === 0, on });
  const openDetails = (item: HistoryItem) => details.open(itemLocation("history", item.mediaId));
  const menu = (item: HistoryItem, isInContinue: boolean): MenuAction[] => [
    { label: resumeVerb(item), disabled: !canPlay(item), run: () => resume(item) },
    ...(isInContinue ? [{ label: "Details", run: () => openDetails(item) }] : []),
    ...(item.position > 0
      ? [
          {
            label: FROM_START,
            disabled: !canPlay(item),
            run: () => start.mutate({ item, fromStart: true }),
          },
        ]
      : []),
    ...([undefined, "next"] as const).map((placement) => ({
      label: placement ? "Play next" : "Queue",
      disabled: !connected,
      run: () => queuePlayed(item, placement),
    })),
    ...browserActions(item.url),
    {
      label: "Play on",
      disabled: !canPlay(item) || !item.playable,
      soundOnly: hasOnlySound(item.sourceLabel),
      playOn: (on) => resume(item, on),
    },
    ...(isInContinue
      ? [
          {
            label: "Remove from Continue",
            disabled: !connected,
            run: () => void removals.fromContinue(item),
          },
        ]
      : []),
  ];
  return { canPlay, resume, openDetails, removeFromContinue: removals.fromContinue, menu };
}

/** What one can do with something a source has: `play` is its press, and `menu` holds the rest. */
export function useFoundActions() {
  const { credentials, available, enqueueProvider, openProvider } = useShell();
  const { connected } = useSessionGate();
  const client = useQueryClient();
  const { play: playOn } = usePlayOn();
  const { isHidden, hide } = useHidden(credentials, connected);
  // Read only when a tile menu is built; empty rows would otherwise leave the proxies untracked and re-render on staleTime.
  const later = useQuery({
    ...forLaterQuery(credentials),
    enabled: connected,
    notifyOnChangeProps: ["data"],
  });
  const favorites = useQuery({
    ...providerFavoritesQuery(credentials),
    enabled: connected,
    notifyOnChangeProps: ["data"],
  });
  const removals = useRemovals(credentials);
  // An album is kept as a channel is, whole.
  const save = async (item: ProviderItem) => {
    try {
      if (item.kind === "media")
        await apiSend(credentials, "/api/for-later", {
          reference: {
            kind: "web",
            url: item.url,
            title: item.title,
            thumbnail: item.thumbnail,
            duration: item.duration,
          },
        });
      else await apiSend(credentials, "/api/providers/favorites", { item });
      const { queryKey } =
        item.kind === "media" ? forLaterQuery(credentials) : providerFavoritesQuery(credentials);
      await client.invalidateQueries({ queryKey });
    } catch (reason) {
      failed("Couldn't save", reason, { about: item, retry: () => void save(item) });
    }
  };
  const removalOf = (item: ProviderItem) => {
    const track = later.data?.items.find((other) => other.url === item.url);
    if (track) return () => removals.fromLater(track);
    return favorites.data?.favorites.some((other) => other.id === item.id)
      ? () => removals.fromFavorites({ kind: "provider", item })
      : undefined;
  };
  const play = (item: ProviderItem, on?: PlayOutput[]) =>
    void playOn((on) => enqueueProvider(item, true, { on }), on);
  const menu = (item: ProviderItem): MenuAction[] => {
    const unsave = removalOf(item);
    return [
      { label: "Play", disabled: !available, run: () => play(item) },
      { label: "Details", run: () => openProvider(item) },
      {
        label: "Play next",
        disabled: !connected,
        run: () => void enqueueProvider(item, false, { placement: "next" }),
      },
      { label: "Queue", disabled: !connected, run: () => void enqueueProvider(item, false) },
      {
        label: unsave ? "Saved" : "Save",
        pressed: !!unsave,
        disabled: !connected || !later.data || !favorites.data,
        run: () => void (unsave ? unsave() : save(item)),
      },
      ...browserActions(item.url),
      { label: "Hide", disabled: !connected, run: () => void hide(item) },
      {
        label: "Play on",
        disabled: !available,
        soundOnly: hasOnlySound(providerNames[item.provider]),
        playOn: (on) => play(item, on),
      },
    ];
  };
  return { isHidden, play, menu };
}
