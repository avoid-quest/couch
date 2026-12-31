import { useQueryClient } from "@tanstack/react-query";
import { aboutStation, failed, type About } from "@/toasts";
import { apiSend, type ApiCredentials } from "@/api/client";
import { createId } from "@/session/session";
import { useOptionalSessionGate } from "@/session/session-context";
import type { ForLaterItem } from "../../../shared/for-later";
import type { ProviderItem } from "../../../shared/providers";
import type { RadioStation } from "../../../shared/radio";
import type { SavedKind } from "../../../shared/saved";
import { savedUndoMs } from "../../../shared/undo";
import type { HistoryItem } from "../../../shared/viewing";
import type { Kept } from "./kept";

export type Favorite =
  | { kind: "provider"; item: ProviderItem }
  | { kind: "radio"; item: RadioStation };
/** What Core knows it by; a list goes as it was seen. */
type Removed = { kind: SavedKind; id: string; revision?: number };

const said = {
  later: "Removed from Saved",
  provider: "Removed from Saved",
  radio: "Removed from Saved",
  list: "Deleted this list",
  played: "Removed from Played",
  continue: "Removed from Continue",
} as const satisfies Record<SavedKind, string>;
const queryKeys = {
  later: "for-later",
  provider: "providers",
  radio: "radio",
  list: "playlists",
  played: "progress",
  continue: "progress",
} as const satisfies Record<SavedKind, string>;
const removedOf = (kept: Kept): Removed => {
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
        [...new Set(items.map(({ kind }) => queryKeys[kind]))].map((key) =>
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
        failed(only === "list" ? "Couldn't delete" : "Couldn't remove", reason, {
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
    fromLater: (item: ForLaterItem) => remove([{ kind: "later", id: item.id }], item),
    fromFavorites: ({ kind, item }: Favorite) =>
      remove([{ kind, id: item.id }], kind === "radio" ? aboutStation(item) : item),
    fromSaved: (all: Kept[], about: About) => remove(all.map(removedOf), about),
  };
}
