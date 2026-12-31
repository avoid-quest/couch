import { useCallback, useMemo, useRef } from "react";
import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { apiSend, type ApiCredentials } from "@/api/client";
import { forLaterQuery } from "@/api/for-later";
import { homeQuery } from "@/api/home";
import { providerFavoritesQuery, providerPageQuery } from "@/api/providers";
import { radioFavoritesListQuery, radioStationQuery } from "@/api/radio";
import { providerCollectionCursor } from "@/collection-pagination";
import { queuePageUrl } from "@/original-page";
import { useOptionalSessionGate } from "@/session/session-context";
import { wasAnswered } from "@/session/what-failed";
import { aboutStation, failed, notice, type About } from "@/toasts";
import type { ForLaterItem, ForLaterReference } from "../../../shared/for-later";
import type { HomeRowId } from "../../../shared/home";
import type { QueueEntry } from "../../../shared/protocol";
import { publishes, type ProviderItem } from "../../../shared/providers";
import type { SavedPlaylist } from "../../../shared/playlists";
import type { RadioStation } from "../../../shared/radio";
import { savedDomains, type KeptId } from "../../../shared/saved";
import type { HistoryItem } from "../../../shared/viewing";
import { useRemovals } from "./removals";

type Found = Omit<ProviderItem, "id"> & { id?: string };
/** What one can save: something a source has, a station, what plays or waits, and what was played. */
export type Savable =
  | { kind: "found"; item: Found }
  | { kind: "station"; item: RadioStation }
  | { kind: "queued"; item: QueueEntry }
  | { kind: "played"; item: HistoryItem };
/** What Core has saved, and whether it wasn't there before. */
type Kept = KeptId & { isNew: boolean; promise?: string };

const aboutOf = (what: Savable): About =>
  what.kind === "station" ? aboutStation(what.item) : what.item;
/** A station that waits in Up next is the station, not the item it plays as. */
const stationIn = (entry: QueueEntry) =>
  entry.source.startsWith("radio:") ? entry.source.slice(6) : undefined;

const pageOf = (what: Savable) =>
  what.kind === "found" || what.kind === "played" ? what.item.url : undefined;

const isPicture = (address: string) => {
  const url = URL.parse(address);
  return /^https?:$/.test(url?.protocol ?? "") && !url?.username && address.length <= 2048;
};
type Page = Pick<ProviderItem, "url" | "title" | "thumbnail" | "collection"> & {
  duration?: number | null;
};
const referenceTo = ({ url, title, thumbnail, duration, collection }: Page): ForLaterReference => ({
  kind: "web",
  url,
  title,
  ...(thumbnail && isPicture(thumbnail) ? { thumbnail } : {}),
  ...(duration != null && duration >= 0 && duration <= 86_400 ? { duration } : {}),
  ...(collection
    ? {
        collection: {
          url: collection.url,
          ...(collection.index === undefined ? {} : { index: collection.index }),
        },
      }
    : {}),
});

/** Where it stands in its series now: Core takes the series' name from the page it read last. */
async function currentPlace(client: QueryClient, credentials: ApiCredentials, item: Found) {
  const { collection, provider, url } = item;
  if (collection?.index === undefined) return collection;
  // AnimeUnity pages use displayed number ranges, which can combine several episodes. The item's own provider refreshes
  // it: Radio archives' Radio Alhara mixes are Mixcloud's.
  const isEpisodePage = provider === "animeunity";
  const page = await client.fetchQuery({
    ...providerPageQuery(
      credentials,
      provider,
      isEpisodePage
        ? { url }
        : { url: collection.url, cursor: providerCollectionCursor(provider, collection) },
    ),
    staleTime: 0,
  });
  const current = page.items.find(
    (other) =>
      other.url === url &&
      other.collection?.url === collection.url &&
      (isEpisodePage || other.collection.index === collection.index),
  );
  if (!current) throw new Error("This collection changed. Refresh it before saving this item.");
  return current.collection;
}

const newOf = ({ provider }: Found) => {
  if (provider === "archives") return "new shows";
  if (provider === "streamingcommunity") return "new episodes";
  return ["youtube", "twitch", "raiplay"].includes(provider) ? "new videos" : "new music";
};

async function send(
  client: QueryClient,
  credentials: ApiCredentials,
  what: Savable,
): Promise<Kept> {
  // What a row of Home will do for it is said only where the house has that row.
  const isShown = (id: HomeRowId) =>
    !!client
      .getQueryData(homeQuery(credentials).queryKey)
      ?.rows.some((row) => row.id === id && row.shown);
  const later = async (reference: ForLaterReference): Promise<Kept> => {
    const { item, isNew } = await apiSend<{ item: { id: string }; isNew: boolean }>(
      credentials,
      "/api/for-later",
      { reference },
      "POST",
      20_000,
    );
    return { kind: "later", id: item.id, isNew };
  };
  if (what.kind === "station") {
    const { station, isNew } = await apiSend<{ station: RadioStation; isNew: boolean }>(
      credentials,
      "/api/radio/favorites",
      { station: what.item },
    );
    const promise = isShown("radio") ? "first in Live radio" : undefined;
    return { kind: "radio", id: station.id, isNew, promise };
  }
  if (what.kind === "queued") {
    const id = stationIn(what.item);
    if (!id) return later({ kind: "queue", id: what.item.id });
    const item = await client.fetchQuery(radioStationQuery(credentials, id));
    return send(client, credentials, { kind: "station", item });
  }
  if (what.kind === "played") {
    const { url } = what.item;
    if (!url) throw new Error("This can't be saved.");
    return later(referenceTo({ ...what.item, url }));
  }
  const { item } = what;
  if (item.kind === "media") {
    const collection = await currentPlace(client, credentials, item);
    return later(referenceTo({ ...item, collection }));
  }
  const { item: page, isNew } = await apiSend<{ item: ProviderItem; isNew: boolean }>(
    credentials,
    "/api/providers/favorites",
    { item },
  );
  const promise =
    publishes(page) && isShown("new") ? `its ${newOf(page)} will be on Home` : undefined;
  return { kind: "provider", id: page.id, isNew, promise };
}

type Lists = { later?: ForLaterItem[]; pages?: ProviderItem[]; stations?: RadioStation[] };
/** Which of Core's lists it belongs in, undefined until that is there, and what stands there for it. */
function lookUp(what: Savable, { later, pages, stations }: Lists) {
  const station =
    what.kind === "station" ? what.item.id : what.kind === "queued" && stationIn(what.item);
  if (station) {
    const item = stations?.find(({ id }) => id === station);
    return { list: stations, kept: item && ({ kind: "radio", item } as const) };
  }
  if (what.kind === "found" && what.item.kind !== "media") {
    const { id, url } = what.item;
    const item = pages?.find((page) => page.id === id || page.url === url);
    return { list: pages, kept: item && ({ kind: "provider", item } as const) };
  }
  const url = what.kind === "queued" ? queuePageUrl(what.item) : pageOf(what);
  const item = url ? later?.find((other) => other.url === url) : undefined;
  return { list: later, kept: item && ({ kind: "later", item } as const) };
}

/**
 * Save, the same for everything and everywhere: whether it is in Saved, and the press that puts it there and says so,
 * or takes it out, each with Undo. What it returns is a menu's action too. `isAsked` is off where nothing can be saved yet.
 */
export function useSave(credentials: ApiCredentials, isAsked = true) {
  const session = useOptionalSessionGate();
  const connected = !!session?.connected;
  const client = useQueryClient();
  const removals = useRemovals(credentials);
  // Read only when a verb is made, so they say themselves what they are followed for.
  const followed = { enabled: connected && isAsked, notifyOnChangeProps: ["data" as const] };
  const later = useQuery({ ...forLaterQuery(credentials), ...followed });
  const pages = useQuery({ ...providerFavoritesQuery(credentials), ...followed });
  const stations = useQuery({ ...radioFavoritesListQuery(credentials), ...followed });
  // Try again means what was pressed: by then another may play.
  const save = useMutation({
    mutationFn: async (what: Savable) => {
      const { isNew, promise, ...kept } = await send(client, credentials, what);
      await client.invalidateQueries({ queryKey: [savedDomains[kept.kind]] });
      const about = aboutOf(what);
      const text = promise ? `Saved, ${promise}` : "Saved";
      // Somebody else saved it first: that isn't this press's to undo.
      if (isNew) session?.offerUndo(text, () => removals.takeBack(kept), about, { repeats: true });
      else notice(text, about.title);
    },
    onError: (error, what) =>
      failed("Couldn't save", error, { about: aboutOf(what), retry: () => save.mutate(what) }),
  });
  const isSaving = save.isPending;
  // The verbs change once something was saved or taken out, not with every render or whatever else a list says anew, as
  // Search makes its hits anew with them.
  const saved = useMemo(
    () =>
      [later.data?.items, pages.data?.favorites, stations.data?.favorites]
        .map((list) => list?.map(({ id }) => id).join() ?? "unknown")
        .join(";"),
    [later.data, pages.data, stations.data],
  );
  const acts = useRef({ save: save.mutate, removals });
  acts.current = { save: save.mutate, removals };
  return useCallback(
    (what: Savable) => {
      const { list, kept } = lookUp(what, {
        later: later.data?.items,
        pages: pages.data?.favorites,
        stations: stations.data?.favorites,
      });
      return {
        saved: !!kept,
        label: kept ? "Remove from Saved" : "Save",
        disabled: !connected || !list || isSaving,
        run: () => {
          if (kept) void acts.current.removals.fromSaved([kept], aboutOf(what));
          else acts.current.save(what);
        },
      };
    },
    [saved, connected, isSaving],
  );
}
export type Save = ReturnType<typeof useSave>;

/**
 * Saves the evening as a list, to play together again: what played, what plays and what is still to come. Core names it
 * by its day, and its page can give it another name.
 */
export function useSaveEvening(credentials: ApiCredentials) {
  const session = useOptionalSessionGate();
  const client = useQueryClient();
  const removals = useRemovals(credentials);
  const save = useMutation({
    mutationFn: async () => {
      const {
        playlist: { id, revision, name },
      } = await apiSend<{ playlist: SavedPlaylist }>(
        credentials,
        "/api/playlists",
        {},
        "POST",
        30_000,
      );
      await client.invalidateQueries({ queryKey: [savedDomains.list] });
      session?.offerUndo("Saved", () => removals.takeBack({ kind: "list", id, revision }), {
        title: name,
        several: true,
      });
    },
    onError: (error) =>
      failed("Couldn't save", error, {
        about: { title: "Up next", several: true },
        retry: wasAnswered(error) ? () => save.mutate() : undefined,
      }),
  });
  return save;
}
