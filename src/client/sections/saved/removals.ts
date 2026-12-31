import { useQueryClient } from "@tanstack/react-query";
import { aboutStation, type About } from "@/toasts";
import { apiJson, apiSend, type ApiCredentials } from "@/api/client";
import { forLaterQuery } from "@/api/for-later";
import { removeFromContinue, removeFromPlayed, undoProgressAction } from "@/api/progress";
import { providerFavoritesQuery } from "@/api/providers";
import { radioFavoritesListQuery } from "@/api/radio";
import { useOptionalSessionGate } from "@/session/session-context";
import type { ForLaterItem } from "../../../shared/for-later";
import type { SavedPlaylistSummary } from "../../../shared/playlists";
import type { ProviderItem } from "../../../shared/providers";
import type { RadioStation } from "../../../shared/radio";
import { savedUndoMs } from "../../../shared/undo";
import type { HistoryItem } from "../../../shared/viewing";
import type { Kept } from "./kept";

export type Favorite =
  | { kind: "provider"; item: ProviderItem }
  | { kind: "radio"; item: RadioStation };
/** How a removal is taken back, and until when it can be. */
type Undo = { undo: () => Promise<void>; until?: number };
type Favorites = { favorites: Favorite["item"][]; savedAt?: Record<string, number> };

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
  const offer = (text: string, { undo, until }: Undo, about: About) =>
    session?.offerUndo(text, undo, about, { until });

  async function progress(
    remove: (credentials: ApiCredentials, mediaId: string) => ReturnType<typeof removeFromContinue>,
    item: HistoryItem,
  ): Promise<Undo | undefined> {
    const refresh = () => client.invalidateQueries({ queryKey: ["progress"] });
    const { undoToken, expiresAt = 0 } = await remove(credentials, item.mediaId);
    await refresh();
    if (!undoToken || expiresAt <= Date.now()) return;
    return {
      until: expiresAt,
      undo: async () => {
        await undoProgressAction(credentials, undoToken);
        await refresh();
      },
    };
  }
  /** One that Core keeps for a while, to be restored by its token. */
  async function restorable(
    path: string,
    id: string,
    queryKey: readonly unknown[],
    body?: unknown,
  ): Promise<Undo | undefined> {
    const refresh = () => client.invalidateQueries({ queryKey });
    const { undoToken } = await apiSend<{ undoToken?: string }>(
      credentials,
      `${path}/${encodeURIComponent(id)}`,
      body,
      "DELETE",
      30_000,
    );
    await refresh();
    if (!undoToken) return;
    return {
      until: Date.now() + savedUndoMs,
      undo: async () => {
        await apiSend(credentials, `${path}/restore`, { token: undoToken }, "POST", 30_000);
        await refresh();
      },
    };
  }
  async function favorite({ kind, item }: Favorite): Promise<Undo> {
    const path = `/api/${kind === "provider" ? "providers" : "radio"}/favorites`;
    const queryKey =
      kind === "provider"
        ? providerFavoritesQuery(credentials).queryKey
        : radioFavoritesListQuery(credentials).queryKey;
    const refresh = () => client.invalidateQueries({ queryKey });
    const list = client.getQueryData<Favorites>(queryKey);
    const before = list?.favorites ?? [];
    const savedAt = list?.savedAt?.[item.id];
    // Undo saves again what was saved, which a result or a tile may describe otherwise.
    const kept = before.find(({ id }) => id === item.id) ?? item;
    await apiSend(credentials, `${path}/${encodeURIComponent(item.id)}`, undefined, "DELETE");
    await refresh();
    return {
      undo: async () => {
        await apiSend(credentials, path, {
          ...(kind === "provider" ? { item: kept } : { station: kept }),
          savedAt,
        });
        // Someone may have changed the list since, so its place is found in the list as it is.
        const place = async () => {
          const { favorites } = await apiJson<Favorites>(credentials, path);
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
    };
  }
  const later = (item: ForLaterItem) =>
    restorable("/api/for-later", item.id, forLaterQuery(credentials).queryKey);
  const list = ({ id, revision }: Pick<SavedPlaylistSummary, "id" | "revision">) =>
    restorable("/api/playlists", id, ["playlists"], { revision });
  const take = (kept: Kept): Promise<Undo | undefined> => {
    if (kept.kind === "later") return later(kept.item);
    if (kept.kind === "list") return list(kept.item);
    if (kept.kind === "played") return progress(removeFromPlayed, kept.item);
    return favorite(kept);
  };
  const said = {
    later: "Removed from Saved",
    provider: "Removed from Saved",
    radio: "Removed from Saved",
    list: "Deleted this list",
    played: "Removed from Played",
  } as const satisfies Record<Kept["kind"], string>;
  return {
    async fromContinue(item: HistoryItem) {
      const taken = await progress(removeFromContinue, item);
      if (taken) offer("Removed from Continue", taken, item);
    },
    async fromLater(item: ForLaterItem) {
      const taken = await later(item);
      if (taken) offer(said.later, taken, item);
    },
    async fromFavorites(removed: Favorite) {
      const about = removed.kind === "provider" ? removed.item : aboutStation(removed.item);
      offer(said.provider, await favorite(removed), about);
    },
    /** Several at once are one removal, with one Undo. What couldn't go says so, and the rest is gone all the same. */
    async fromSaved(all: Kept[], about: About) {
      const taken: Undo[] = [];
      let problem: unknown;
      for (const kept of all)
        try {
          const undo = await take(kept);
          if (undo) taken.push(undo);
        } catch (error) {
          problem ??= error;
        }
      const ends = taken.flatMap(({ until }) => until ?? []);
      if (taken.length)
        offer(
          all.length === 1 && all[0] ? said[all[0].kind] : "Removed",
          {
            // The last one first, so each finds its neighbours where they were.
            undo: async () => {
              for (const { undo } of taken.toReversed()) await undo();
            },
            until: ends.length ? Math.min(...ends) : undefined,
          },
          about,
        );
      if (problem) throw problem;
    },
  };
}
