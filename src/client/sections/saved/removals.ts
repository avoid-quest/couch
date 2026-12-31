import { useQueryClient } from "@tanstack/react-query";
import { apiSend, type ApiCredentials } from "@/api/client";
import { forLaterQuery } from "@/api/for-later";
import { removeFromContinue, undoProgressAction } from "@/api/progress";
import { providerFavoritesQuery } from "@/api/providers";
import { radioFavoritesListQuery } from "@/api/radio";
import { savedNotice } from "@/copy";
import { useOptionalSessionGate } from "@/session/session-context";
import type { ForLaterItem } from "../../../shared/for-later";
import type { ProviderItem } from "../../../shared/providers";
import type { RadioStation } from "../../../shared/radio";
import type { HistoryItem } from "../../../shared/viewing";

export type Favorite =
  | { kind: "provider"; item: ProviderItem }
  | { kind: "radio"; item: RadioStation };

/** Takes something out of Continue or Saved, with the Undo that puts it back in its place: the same from every screen. */
export function useRemovals(credentials: ApiCredentials) {
  const session = useOptionalSessionGate();
  const client = useQueryClient();
  return {
    async fromContinue(item: HistoryItem) {
      const refresh = () => client.invalidateQueries({ queryKey: ["progress"] });
      const { undoToken, expiresAt = 0 } = await removeFromContinue(credentials, item.mediaId);
      const left = expiresAt - Date.now();
      if (undoToken && left > 0)
        session?.offerUndo(
          `Removed ${item.title} from Continue.`,
          async () => {
            await undoProgressAction(credentials, undoToken);
            await refresh();
          },
          left,
        );
      await refresh();
    },
    async fromLater(item: ForLaterItem) {
      const refresh = () =>
        client.invalidateQueries({ queryKey: forLaterQuery(credentials).queryKey });
      const removed = await apiSend<{ undoToken?: string }>(
        credentials,
        `/api/for-later/${encodeURIComponent(item.id)}`,
        undefined,
        "DELETE",
      );
      if (removed.undoToken)
        session?.offerUndo(savedNotice(item.title, false), async () => {
          await apiSend(credentials, "/api/for-later/restore", { token: removed.undoToken });
          await refresh();
        });
      await refresh();
    },
    async fromFavorites({ kind, item }: Favorite) {
      const path = `/api/${kind === "provider" ? "providers" : "radio"}/favorites`;
      const queryKey =
        kind === "provider"
          ? providerFavoritesQuery(credentials).queryKey
          : radioFavoritesListQuery(credentials).queryKey;
      const refresh = () => client.invalidateQueries({ queryKey });
      // Undo saves again what was saved, which a result or a tile may describe otherwise, then puts its store back in
      // the order it had.
      const favorites =
        client.getQueryData<{ favorites: Favorite["item"][] }>(queryKey)?.favorites ?? [];
      const kept = favorites.find(({ id }) => id === item.id) ?? item;
      const order = favorites.map(({ id }) => id);
      await apiSend(credentials, `${path}/${encodeURIComponent(item.id)}`, undefined, "DELETE");
      session?.offerUndo(
        savedNotice(kind === "provider" ? item.title : item.name, false),
        async () => {
          await apiSend(
            credentials,
            path,
            kind === "provider" ? { item: kept } : { station: kept },
          );
          if (order.includes(item.id)) await apiSend(credentials, `${path}/reorder`, { order });
          await refresh();
        },
      );
      await refresh();
    },
  };
}
