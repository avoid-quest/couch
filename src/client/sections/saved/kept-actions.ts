import { apiSend } from "@/api/client";
import { loadForLater } from "@/api/for-later";
import { hasOnlySound } from "@/art-shape";
import { usePlayOn } from "@/components/PlayOn";
import type { MenuAction } from "@/components/RowMenu";
import { itemLocation, useDetailNavigation } from "@/detail-navigation";
import { browserActions } from "@/original-page";
import { savedSourceLabel } from "@/saved-source";
import { useHomeVerb } from "@/sections/home/home-rows";
import { useShell } from "@/sections/shell/shell-context";
import { providerAction, radioAction } from "@/session/enqueue";
import { useSessionGate } from "@/session/session-context";
import { wasAnswered } from "@/session/what-failed";
import { failed, type About } from "@/toasts";
import { playOnQuery, type PlayOutput } from "../../../shared/play-on";
import { providerNames } from "../../../shared/providers";
import { factsOf, type Kept } from "./kept";
import { useRemovals } from "./removals";

const pictureOf = (kept: Kept): Pick<About, "thumbnail" | "images"> => {
  if (kept.kind === "radio") return { thumbnail: kept.item.logoUrl };
  if (kept.kind === "list") return {};
  return { thumbnail: kept.item.thumbnail, images: kept.item.images };
};
const about = (kept: Kept): About => ({ title: factsOf(kept).title, ...pictureOf(kept) });
const pageOf = (kept: Kept) => {
  if (kept.kind === "radio") return kept.item.homepage;
  return kept.kind === "list" ? undefined : kept.item.url;
};
const isSoundOnly = (kept: Kept) => {
  if (kept.kind === "radio") return true;
  if (kept.kind === "list") return false;
  if (kept.kind === "later") return hasOnlySound(savedSourceLabel(kept.item));
  return hasOnlySound(
    kept.kind === "played" ? kept.item.sourceLabel : providerNames[kept.item.provider],
  );
};

/** What one can do with what Saved holds, one at a time or several together. */
export function useKeptActions(onOpenList: (id: string) => void) {
  const { credentials, available, openProvider, enqueueProvider, enqueueRadio, playHistory } =
    useShell();
  const { state, connected, command, queue, videoQualityPreference } = useSessionGate();
  const { play: playOn } = usePlayOn();
  const details = useDetailNavigation();
  const removals = useRemovals(credentials);
  const homeVerb = useHomeVerb();
  const canPlay = (kept: Kept) =>
    available &&
    (kept.kind === "played" ? !!(kept.item.playable || kept.item.queueEntryId) : true) &&
    (kept.kind === "list" ? kept.item.entryCount > 0 : true);

  const loadList = (
    { id, revision }: { id: string; revision: number },
    mode: "play" | "append" | "next",
    on?: PlayOutput[],
  ) =>
    apiSend(
      credentials,
      `/api/playlists/${encodeURIComponent(id)}/load${playOnQuery(on)}`,
      { revision, mode },
      "POST",
      30_000,
    );
  const play = (kept: Kept, on?: PlayOutput[]): Promise<unknown> =>
    playOn(async (on) => {
      if (kept.kind === "provider") return enqueueProvider(kept.item, true, { on });
      if (kept.kind === "radio") return enqueueRadio(kept.item, true, { on });
      if (kept.kind === "played")
        return playHistory(kept.item, { fromStart: kept.item.position === 0, on });
      try {
        await (kept.kind === "list"
          ? loadList(kept.item, "play", on)
          : loadForLater(credentials, kept.item.id, "play", on));
        return true;
      } catch (reason) {
        failed("Couldn't play", reason, {
          about: about(kept),
          retry: wasAnswered(reason) ? () => void play(kept, on) : undefined,
        });
        return false;
      }
    }, on);
  /** Puts one in Up next, without a word. */
  const add = (kept: Kept, placement?: "next"): Promise<unknown> => {
    const { quality } = videoQualityPreference;
    if (kept.kind === "provider")
      return command(providerAction(kept.item, false, { placement }, quality));
    if (kept.kind === "radio") return command(radioAction(kept.item, false, { placement }));
    if (kept.kind === "list") return loadList(kept.item, placement ?? "append");
    if (kept.kind === "later")
      return loadForLater(credentials, kept.item.id, placement ?? "append");
    return apiSend(credentials, `/api/progress/${encodeURIComponent(kept.item.mediaId)}/queue`, {
      profileId: state?.activeProfile.id,
      placement,
    });
  };
  /** Several are queued one after another, as one thing with one Undo. Try again goes on where it was refused. */
  const enqueue = (all: Kept[], what: About, placement?: "next") => {
    // Each one that comes next goes before the others, so the last is queued first.
    const left = placement ? all.toReversed() : [...all];
    const send = (): Promise<unknown> =>
      queue(what.title, async () => {
        for (let kept = left[0]; kept; kept = left[0]) {
          await add(kept, placement);
          left.shift();
        }
      }).catch((reason) =>
        failed("Couldn't queue", reason, {
          about: what,
          retry: wasAnswered(reason) ? () => void send() : undefined,
        }),
      );
    return send();
  };
  const remove = (all: Kept[], what: About): Promise<void> =>
    removals.fromSaved(all, what).catch((reason) =>
      failed(all.length > 1 ? "Couldn't remove all of it" : "Couldn't remove", reason, {
        about: what,
      }),
    );

  /** Its press: what has a page opens it, anything else plays. */
  const primary = (kept: Kept) => {
    if (kept.kind === "later" || kept.kind === "played") {
      const href =
        kept.kind === "later"
          ? itemLocation("saved", kept.item.id)
          : itemLocation("history", kept.item.mediaId);
      return { label: "Details", href, onClick: () => details.open(href) };
    }
    if (kept.kind === "list") return { label: "Open", onClick: () => onOpenList(kept.item.id) };
    if (kept.kind === "provider" && kept.item.kind !== "media")
      return { label: "Open", disabled: !connected, onClick: () => openProvider(kept.item) };
    return { label: "Play", disabled: !canPlay(kept), onClick: () => void play(kept) };
  };
  /** `moves` are there where the order is one's own. */
  const menu = (kept: Kept, moves: MenuAction[]): MenuAction[] => {
    const { kind, item } = kept;
    const isPlayable = canPlay(kept);
    return [
      ...(kind === "radio"
        ? [{ label: "Details", run: () => details.open(itemLocation("radio", item.id)) }]
        : []),
      {
        label: kind === "played" && item.position > 0 ? "Resume" : "Play",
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
        run: () => void enqueue([kept], about(kept), placement),
      })),
      ...(kind === "provider" && item.kind !== "media" ? homeVerb(item) : []),
      ...browserActions(pageOf(kept) ?? undefined),
      ...moves,
      {
        label: kind === "played" ? "Remove from Played" : kind === "list" ? "Delete" : "Remove",
        disabled: !connected,
        run: () => void remove([kept], about(kept)),
      },
    ];
  };
  return {
    canPlay,
    primary,
    menu,
    /** Plays the first and queues the others after it. */
    playAll: async (all: Kept[], what: About) => {
      const [first, ...rest] = all;
      if (first && (await play(first)) !== false && rest.length) await enqueue(rest, what);
    },
    enqueue,
    remove,
  };
}
