import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiSend } from "@/api/client";
import { forLaterQuery, loadForLater } from "@/api/for-later";
import { useHidden } from "@/api/hidden";
import { providerFavoritesQuery } from "@/api/providers";
import { hasOnlySound } from "@/art-shape";
import { FROM_START, usePlayOn } from "@/components/PlayOn";
import type { MenuAction } from "@/components/RowMenu";
import { itemLocation, useDetailNavigation } from "@/detail-navigation";
import { browserActions } from "@/original-page";
import { savedSourceLabel } from "@/saved-source";
import { useRemovals } from "@/sections/saved/removals";
import { useShell } from "@/sections/shell/shell-context";
import { useSessionGate } from "@/session/session-context";
import { wasAnswered } from "@/session/what-failed";
import { failed, type About } from "@/toasts";
import type { ForLaterItem } from "../../../shared/for-later";
import type { PlayOutput } from "../../../shared/play-on";
import { providerNames, type ProviderItem } from "../../../shared/providers";
import type { HistoryItem } from "../../../shared/viewing";
import { resumeVerb } from "./continue";

// A tile's menu holds its Details' verbs, and Details itself where the press plays.

function useItemVerbs() {
  const { queue } = useSessionGate();
  const queueItem = (about: About, work: () => Promise<unknown>) =>
    void queue(about.title, work).catch((reason) =>
      failed("Couldn't queue", reason, {
        about,
        retry: wasAnswered(reason) ? () => queueItem(about, work) : undefined,
      }),
    );
  const remove = (about: About, work: () => Promise<unknown>) =>
    void work().catch((reason) =>
      failed("Couldn't remove", reason, { about, retry: () => remove(about, work) }),
    );
  return { queueItem, remove };
}

/** What one can do with something played before: `resume` is its press in Continue, and `menu` the rest. */
export function useHistoryActions() {
  const shell = useShell();
  const { credentials, available } = shell;
  const { state, connected } = useSessionGate();
  const { play } = usePlayOn();
  const details = useDetailNavigation();
  const removals = useRemovals(credentials);
  const { queueItem, remove } = useItemVerbs();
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
  const removeFromContinue = (item: HistoryItem) => remove(item, () => removals.fromContinue(item));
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
      run: () =>
        queueItem(item, () =>
          apiSend(credentials, `/api/progress/${encodeURIComponent(item.mediaId)}/queue`, {
            profileId: state?.activeProfile.id,
            placement,
          }),
        ),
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
            run: () => removeFromContinue(item),
          },
        ]
      : []),
  ];
  return { canPlay, resume, openDetails, removeFromContinue, menu };
}

export function useSavedMenu() {
  const { credentials, available } = useShell();
  const { connected } = useSessionGate();
  const { play } = usePlayOn();
  const removals = useRemovals(credentials);
  const { queueItem, remove } = useItemVerbs();
  return (item: ForLaterItem): MenuAction[] => {
    const start = (on?: PlayOutput[]) =>
      void play((on) => loadForLater(credentials, item.id, "play", on), on).catch((reason) =>
        failed("Couldn't play", reason, {
          about: item,
          retry: wasAnswered(reason) ? () => start(on) : undefined,
        }),
      );
    return [
      { label: "Play", disabled: !available, run: () => start() },
      ...(["next", "append"] as const).map((mode) => ({
        label: mode === "next" ? "Play next" : "Queue",
        disabled: !connected,
        run: () => queueItem(item, () => loadForLater(credentials, item.id, mode)),
      })),
      {
        label: "Play on",
        disabled: !available,
        soundOnly: hasOnlySound(savedSourceLabel(item)),
        playOn: start,
      },
      ...browserActions(item.url),
      {
        label: "Remove",
        disabled: !connected,
        run: () => remove(item, () => removals.fromLater(item)),
      },
    ];
  };
}

/** What one can do with something a source has: `play` is its press, and `menu` holds the rest. */
export function useFoundActions() {
  const { credentials, available, enqueueProvider, openProvider } = useShell();
  const { connected } = useSessionGate();
  const client = useQueryClient();
  const { play: playOn } = usePlayOn();
  const { isHidden, hide } = useHidden(credentials, connected);
  const later = useQuery({ ...forLaterQuery(credentials), enabled: connected });
  const favorites = useQuery({ ...providerFavoritesQuery(credentials), enabled: connected });
  const removals = useRemovals(credentials);
  const { remove } = useItemVerbs();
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
        run: () => (unsave ? remove(item, unsave) : void save(item)),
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
