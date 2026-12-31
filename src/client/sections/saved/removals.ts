import { useQueryClient } from "@tanstack/react-query";
import { failed, type About } from "@/toasts";
import { ApiError, apiSend, type ApiCredentials } from "@/api/client";
import { createId } from "@/session/session";
import { useOptionalSessionGate } from "@/session/session-context";
import { savedDomains, type SavedKind } from "../../../shared/saved";
import { savedUndoMs } from "../../../shared/undo";
import type { HistoryItem } from "../../../shared/viewing";
import type { KeptItem } from "./kept";

/** What Core knows it by; a list goes as it was seen. */
type Removed = { kind: SavedKind; id: string; revision?: number };

const said = {
  later: "Removed from Saved",
  provider: "Removed from Saved",
  radio: "Removed from Saved",
  list: "Removed from Saved",
  played: "Removed from Played",
  continue: "Removed from Continue",
} as const satisfies Record<SavedKind, string>;
const removedOf = (kept: KeptItem): Removed => {
  if (kept.kind === "played") return { kind: kept.kind, id: kept.item.mediaId };
  if (kept.kind === "list")
    return { kind: kept.kind, id: kept.item.id, revision: kept.item.revision };
  return { kind: kept.kind, id: kept.item.id };
};

/** Takes something out of Continue or Saved, with the Undo that puts it back in its place: the same from every screen. */
export function useRemovals(credentials: ApiCredentials) {
  const session = useOptionalSessionGate();
  const client = useQueryClient();
  /**
   * Any number at once, whatever they are, with one Undo for all of them: Core takes them out together. It says itself
   * what failed; the answer is whether they went.
   */
  const remove = (items: Removed[], about: About): Promise<boolean> => {
    // This page names the removal, so that an answer that got lost loses nothing: asked again, Core says what it did.
    const token = createId();
    const only = items.length === 1 ? items[0]?.kind : undefined;
    const refresh = () =>
      Promise.all(
        [...new Set(items.map(({ kind }) => savedDomains[kind]))].map((key) =>
          client.invalidateQueries({ queryKey: [key] }),
        ),
      );
    const send = async (): Promise<boolean> => {
      try {
        const { removed } = await apiSend<{ removed: number }>(credentials, "/api/saved/remove", {
          items,
          token,
        });
        const until = Date.now() + savedUndoMs;
        await refresh();
        const undo = async () => {
          await apiSend(credentials, "/api/saved/restore", { token });
          await refresh();
        };
        session?.offerUndo(
          only ? said[only] : "Removed",
          undo,
          // What plays now stays in Played, so it can be fewer.
          removed === items.length
            ? about
            : { ...about, title: `${removed} of ${items.length} items` },
          { until, repeats: true },
        );
        return true;
      } catch (reason) {
        failed("Couldn't remove", reason, {
          about,
          retry: () => void send(),
        });
        return false;
      }
    };
    return send();
  };
  return {
    fromContinue: (item: HistoryItem) => remove([{ kind: "continue", id: item.mediaId }], item),
    fromSaved: (all: KeptItem[], about: About) => remove(all.map(removedOf), about),
    /** Undoes a Save. Asked again it does no harm: what is gone is gone. A list somebody changed since stays. */
    takeBack: async (item: Removed) => {
      const isGone = (reason: unknown) =>
        item.kind !== "list" && reason instanceof ApiError && reason.status === 404;
      await apiSend(credentials, "/api/saved/remove", { items: [item], token: createId() }).catch(
        (reason) => {
          if (!isGone(reason)) throw reason;
        },
      );
      await client.invalidateQueries({ queryKey: [savedDomains[item.kind]] });
    },
  };
}
