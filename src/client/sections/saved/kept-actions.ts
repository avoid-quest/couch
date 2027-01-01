import { apiSend } from "@/api/client";
import { loadForLater } from "@/api/for-later";
import { hasOnlySound } from "@/art-shape";
import { usePlayOn } from "@/components/PlayOn";
import type { MenuAction } from "@/components/RowMenu";
import { itemLocation, useDetailNavigation } from "@/detail-navigation";
import { inOrder } from "@/in-order";
import { browserActions } from "@/original-page";
import { savedSourceLabel } from "@/saved-source";
import { useHomeVerb } from "@/sections/home/home-rows";
import { useShell } from "@/sections/shell/shell-context";
import { deviceId } from "@/session/device-id";
import { providerAction, radioAction } from "@/session/enqueue";
import { useSessionGate } from "@/session/session-context";
import { wasAnswered } from "@/session/what-failed";
import { failed } from "@/toasts";
import { forItsScreen } from "@/video-quality";

import { playOnQuery, type PlayOutput } from "../../../shared/play-on";
import { providerNames } from "../../../shared/providers";
import type { Kept } from "./kept";
import { useRemovals } from "./removals";

const pageOf = (kept: Kept) => {
  if (kept.kind === "radio") return kept.item.homepage;
  return kept.kind === "list" ? undefined : kept.item.url;
};
const isSoundOnly = (kept: Kept) => {
  if (kept.kind === "radio") return true;
  if (kept.kind === "list") return false;
  if (kept.kind === "later") return hasOnlySound(savedSourceLabel(kept.item));
  return hasOnlySound(
    kept.kind === "played"
      ? kept.item.sourceLabel
      : providerNames[kept.item.provider]
  );
};

export function useKeptActions(onOpenList: (id: string) => void) {
  const {
    credentials,
    available,
    openProvider,
    enqueueProvider,
    enqueueRadio,
    playHistory,
  } = useShell();
  const { state, connected, command, queue, videoQualityPreference } =
    useSessionGate();
  const { play: playOn } = usePlayOn();
  const details = useDetailNavigation();
  const removals = useRemovals(credentials);
  const homeVerb = useHomeVerb();
  const canPlay = (kept: Kept) =>
    available &&
    (kept.kind === "played"
      ? !!(kept.item.playable || kept.item.queueEntryId)
      : true) &&
    (kept.kind === "list" ? kept.item.entryCount > 0 : true);

  const loadList = (
    { id, revision }: { id: string; revision: number },
    mode: "play" | "append" | "next",
    on?: PlayOutput[]
  ) =>
    apiSend(
      credentials,
      `/api/playlists/${encodeURIComponent(id)}/load${playOnQuery(on)}`,
      { revision, mode },
      "POST",
      30_000
    );
  const play = (kept: Kept, on?: PlayOutput[]): Promise<unknown> =>
    playOn(async (where) => {
      if (kept.kind === "provider")
        return enqueueProvider(kept.item, true, { on: where });
      if (kept.kind === "radio")
        return enqueueRadio(kept.item, true, { on: where });
      if (kept.kind === "played")
        return playHistory(kept.item, {
          fromStart: kept.item.position === 0,
          on: where,
        });
      try {
        await (kept.kind === "list"
          ? loadList(kept.item, "play", where)
          : loadForLater(credentials, kept.item.id, "play", where));
        return true;
      } catch (reason) {
        failed("Couldn't play", reason, {
          retry: wasAnswered(reason) ? () => void play(kept, where) : undefined,
        });
        return false;
      }
    }, on);
  const add = (kept: Kept, placement?: "next"): Promise<unknown> => {
    if (kept.kind === "provider") {
      const { quality, own } = videoQualityPreference;
      const action = providerAction(kept.item, false, { placement }, quality);
      return command(
        forItsScreen(action, { usual: quality, own }, state, deviceId())
      );
    }
    if (kept.kind === "radio")
      return command(radioAction(kept.item, false, { placement }));
    if (kept.kind === "list") return loadList(kept.item, placement ?? "append");
    if (kept.kind === "later")
      return loadForLater(credentials, kept.item.id, placement ?? "append");
    return apiSend(
      credentials,
      `/api/progress/${encodeURIComponent(kept.item.mediaId)}/queue`,
      {
        profileId: state?.activeProfile.id,
        placement,
      }
    );
  };
  const enqueue = (all: Kept[], placement?: "next") => {
    const left = placement ? all.toReversed() : [...all];
    const send = (): Promise<unknown> =>
      queue(() =>
        inOrder([...left], async (kept) => {
          await add(kept, placement);
          left.shift();
        })
      ).catch((reason: unknown) =>
        failed("Couldn't queue", reason, {
          retry: wasAnswered(reason) ? () => void send() : undefined,
        })
      );
    return send();
  };

  const primary = (kept: Kept) => {
    if (kept.kind === "later" || kept.kind === "played") {
      const href =
        kept.kind === "later"
          ? itemLocation("saved", kept.item.id)
          : itemLocation("history", kept.item.mediaId);
      return { label: "Details", href, onClick: () => details.open(href) };
    }
    if (kept.kind === "list")
      return { label: "Open", onClick: () => onOpenList(kept.item.id) };
    if (kept.kind === "provider" && kept.item.kind !== "media")
      return {
        label: "Open",
        disabled: !connected,
        onClick: () => openProvider(kept.item),
      };
    return {
      label: "Play",
      disabled: !canPlay(kept),
      onClick: () => void play(kept),
    };
  };
  const menu = (kept: Kept, moves: MenuAction[]): MenuAction[] => {
    const { kind, item } = kept;
    const isPlayable = canPlay(kept);
    return [
      ...(kind === "radio"
        ? [
            {
              label: "Details",
              run: () => details.open(itemLocation("radio", item.id)),
            },
          ]
        : []),
      {
        label: kind === "played" && item.position > 0 ? "Continue" : "Play",
        disabled: !isPlayable,
        run: () => void play(kept),
      },
      {
        label: "Play on",
        disabled: !isPlayable || (kind === "played" && !item.playable),
        soundOnly: isSoundOnly(kept),
        playOn: (on) => void play(kept, on),
      },
      ...(["next", undefined] as const).map((placement) => ({
        label: placement ? "Play next" : "Queue",
        disabled: !connected || (kind === "list" && !item.entryCount),
        run: () => void enqueue([kept], placement),
      })),
      ...(kind === "provider" && item.kind !== "media" ? homeVerb(item) : []),
      ...browserActions(pageOf(kept) ?? undefined),
      ...moves,
      {
        label: kind === "played" ? "Remove from Played" : "Remove from Saved",
        disabled: !connected,
        run: () => void removals.fromSaved([kept]),
      },
    ];
  };
  return {
    canPlay,
    primary,
    menu,
    playAll: async (all: Kept[]) => {
      const [first, ...rest] = all;
      if (first && (await play(first)) !== false && rest.length)
        await enqueue(rest);
    },
    enqueue,
    remove: removals.fromSaved,
  };
}
