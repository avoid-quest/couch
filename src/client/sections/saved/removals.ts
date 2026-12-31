import { useQueryClient } from "@tanstack/react-query";
import { aboutStation } from "@/toasts";
import { apiJson, apiSend, type ApiCredentials } from "@/api/client";
import { forLaterQuery } from "@/api/for-later";
import { removeFromContinue, undoProgressAction } from "@/api/progress";
import { providerFavoritesQuery } from "@/api/providers";
import { radioFavoritesListQuery } from "@/api/radio";
import { useOptionalSessionGate } from "@/session/session-context";
import type { ForLaterItem } from "../../../shared/for-later";
import type { ProviderItem } from "../../../shared/providers";
import type { RadioStation } from "../../../shared/radio";
import { savedUndoMs } from "../../../shared/undo";
import type { HistoryItem } from "../../../shared/viewing";

export type Favorite =
  | { kind: "provider"; item: ProviderItem }
  | { kind: "radio"; item: RadioStation };

/** `now` with `id` after the nearest one that came before it and is still there, else before the nearest that came after. */
function backInPlace(now: string[], before: string[], id: string) {
  const others = now.filter((other) => other !== id);
  const place = before.indexOf(id);
  const previous = before.slice(0, place).findLast((other) => others.includes(other));
  const next = before.slice(place + 1).find((other) => others.includes(other));
  if (place < 0 || (!previous && !next)) return;
  return others.toSpliced(previous ? others.indexOf(previous) + 1 : others.indexOf(next!), 0, id);
}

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
          "Removed from Continue",
          async () => {
            await undoProgressAction(credentials, undoToken);
            await refresh();
          },
          item,
          { until: expiresAt },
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
        session?.offerUndo(
          "Removed from Saved",
          async () => {
            await apiSend(credentials, "/api/for-later/restore", { token: removed.undoToken });
            await refresh();
          },
          item,
          { until: Date.now() + savedUndoMs },
        );
      await refresh();
    },
    async fromFavorites({ kind, item }: Favorite) {
      const path = `/api/${kind === "provider" ? "providers" : "radio"}/favorites`;
      const queryKey =
        kind === "provider"
          ? providerFavoritesQuery(credentials).queryKey
          : radioFavoritesListQuery(credentials).queryKey;
      const refresh = () => client.invalidateQueries({ queryKey });
      const before =
        client.getQueryData<{ favorites: Favorite["item"][] }>(queryKey)?.favorites ?? [];
      // Undo saves again what was saved, which a result or a tile may describe otherwise.
      const kept = before.find(({ id }) => id === item.id) ?? item;
      await apiSend(credentials, `${path}/${encodeURIComponent(item.id)}`, undefined, "DELETE");
      session?.offerUndo(
        "Removed from Saved",
        async () => {
          await apiSend(
            credentials,
            path,
            kind === "provider" ? { item: kept } : { station: kept },
          );
          // Someone may have changed the list since, so its place is found in the list as it is.
          const place = async () => {
            const { favorites } = await apiJson<{ favorites: Favorite["item"][] }>(
              credentials,
              path,
            );
            const order = backInPlace(
              favorites.map(({ id }) => id),
              before.map(({ id }) => id),
              item.id,
            );
            if (order) await apiSend(credentials, `${path}/reorder`, { order });
          };
          // Core refuses an order when the list changed after it was read. It is saved by then, so only its place is at stake.
          await place()
            .catch(place)
            .catch(() => undefined);
          await refresh();
        },
        kind === "provider" ? item : aboutStation(item),
      );
      await refresh();
    },
  };
}
