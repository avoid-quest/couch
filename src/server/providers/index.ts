import { Predicate } from "effect";
import { takeRows, type Take } from "../saved";
import { rememberSavedAt, savedTime, savedTimes } from "../saved-at";
import { openDatabase } from "../sqlite";
import {
  pageSection,
  providerForUrl,
  type BrowseRequest,
  type ProviderId,
  type ProviderItem,
  type ProviderPage,
} from "../../shared/providers";
import type { Latest } from "../newest";
import { newestPart } from "../../shared/newest-list";
import { ProviderError, providerItemId, withDeadline } from "./http";
import { streamingCommunityOrigin as defaultStreamingCommunityOrigin } from "../../shared/streamingcommunity";
import {
  streamingCommunityBrowse,
  streamingCommunityList,
  streamingCommunityPreview,
} from "../streamingcommunity";
import { browseYouTube, newestYouTube, youtubeChannelTitle } from "./youtube";
import { browseTwitch, liveTwitchChannels } from "./twitch";
import { browseRaiPlay } from "./raiplay";
import { browseBandcamp } from "./bandcamp";
import { browseSoundCloud, loadSoundCloudList } from "./soundcloud";
import { browseSpotify, loadSpotifyList } from "./spotify";
import {
  browseAnimeSaturn,
  browseAnimeUnity,
  browseMovies123,
  loadAnimeSaturnList,
  loadAnimeUnityList,
  loadMovies123List,
} from "./video";
import { browseMixcloud, loadMixcloudList } from "./mixcloud";
import { browseArchives, loadArchiveList } from "./archives";
import { archiveLink } from "../../shared/archives";
import { mixcloudLink } from "../../shared/mixcloud";
import { animeSaturnPageUrl } from "../../shared/animesaturn";
import { animeUnityPageUrl } from "../../shared/animeunity";
import { movies123PageUrl } from "../../shared/movies123";
import { loadBandcampAlbum } from "./bandcamp";
import {
  browseBandcampFan,
  loadBandcampFan,
  startBandcampFan,
  type FanListRest,
} from "./bandcamp-fans";
import { bandcampFanUrl } from "../../shared/providers";
import { loadRaiPlayProgramme } from "./raiplay";
import { loadYouTubePlaylist } from "./youtube";
import { ExtractionError } from "../media-errors";
import { ControllerError } from "../devices";

type Adapter = (request: BrowseRequest, signal?: AbortSignal) => Promise<ProviderPage>;
const adapters = (
  streamingCommunityOrigin: () => Promise<string>,
): Record<ProviderId, Adapter> => ({
  youtube: browseYouTube,
  twitch: browseTwitch,
  raiplay: browseRaiPlay,
  // A fan's collection or wishlist is a page of its own; search, albums and tracks are the catalogue's.
  bandcamp: (request, signal) =>
    request.url && bandcampFanUrl(request.url)
      ? browseBandcampFan(request.url, request.cursor, signal)
      : browseBandcamp(request, signal),
  soundcloud: browseSoundCloud,
  streamingcommunity: async (request, signal) =>
    streamingCommunityBrowse(request, await streamingCommunityOrigin(), signal),
  movies123: browseMovies123,
  animesaturn: browseAnimeSaturn,
  animeunity: browseAnimeUnity,
  mixcloud: browseMixcloud,
  archives: browseArchives,
  spotify: browseSpotify,
});
const providerIds = new Set(Object.keys(adapters(async () => "")));
// Every source's search, and RaiPlay's live channels beside it, at once.
const maxReads = providerIds.size + 1;
// Nobody waits for what's new, and a site that takes longer is asked again in an hour.
const newestTime = 15_000;

function publicUrl(value: unknown, provider?: ProviderId): string {
  if (typeof value !== "string" || value.length > 4096 || /[\u0000-\u0020\u007f\\]/.test(value))
    throw new ProviderError("Couch can't open this link.", 400);
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new ProviderError("Couch can't open this link.", 400);
  }
  const hostAllowed = (candidate: ProviderId) =>
    candidate === "movies123"
      ? !!movies123PageUrl(url.href)
      : candidate === "animesaturn"
        ? !!animeSaturnPageUrl(url.href)
        : candidate === "animeunity"
          ? !!animeUnityPageUrl(url.href)
          : candidate === "mixcloud"
            ? !!mixcloudLink(url.href)
            : candidate === "archives"
              ? !!archiveLink(url.href)
              : providerForUrl(url.href) === candidate;
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    (provider && !hostAllowed(provider))
  )
    throw new ProviderError("Couch can't open this link.", 400);
  return url.href;
}

function savedItem(value: unknown): ProviderItem {
  if (
    !Predicate.isObject(value) ||
    !providerIds.has(String(value.provider)) ||
    !["media", "collection", "channel"].includes(String(value.kind)) ||
    typeof value.title !== "string" ||
    !value.title.trim() ||
    value.title.length > 200 ||
    /[\u0000-\u001f\u007f]/.test(value.title)
  )
    throw new ProviderError("Invalid saved item.", 400);
  const provider = value.provider as ProviderId;
  const url = publicUrl(value.url, provider);
  const item: ProviderItem = {
    id: providerItemId(provider, url),
    provider,
    kind: value.kind as ProviderItem["kind"],
    title: value.title.trim(),
    url,
  };
  if (value.thumbnail !== undefined) item.thumbnail = publicUrl(value.thumbnail);
  if (value.images !== undefined) {
    if (!Array.isArray(value.images) || value.images.length > 16)
      throw new ProviderError("Invalid saved item metadata.", 400);
    const pixels = (size: unknown) => (Number.isSafeInteger(size) ? Number(size) : undefined);
    item.images = value.images.map((image) => ({
      url: publicUrl(image?.url),
      width: pixels(image?.width),
      height: pixels(image?.height),
    }));
  }
  for (const key of ["description", "subtitle"] as const) {
    if (value[key] === undefined) continue;
    if (
      typeof value[key] !== "string" ||
      value[key].length > (key === "description" ? 2000 : 300) ||
      /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value[key])
    )
      throw new ProviderError("Invalid saved item metadata.", 400);
    item[key] = value[key];
  }
  if (value.duration !== undefined) {
    if (
      typeof value.duration !== "number" ||
      !Number.isFinite(value.duration) ||
      value.duration < 0
    )
      throw new ProviderError("Invalid media duration.", 400);
    item.duration = value.duration;
  }
  if (value.live !== undefined) {
    if (typeof value.live !== "boolean") throw new ProviderError("Invalid live status.", 400);
    item.live = value.live;
  }
  if (provider === "youtube" && item.kind === "channel")
    item.title = youtubeChannelTitle(
      url,
      item.title,
      item.subtitle?.replace(/\s+/g, " ").trim().slice(0, 200),
    );
  return item;
}

// A saved or browsed list expands at queue time so the queue itself stays flat.
export async function loadProviderList(
  provider: ProviderId,
  url: string,
  signal?: AbortSignal,
): Promise<ProviderPage> {
  if (provider === "soundcloud") return loadSoundCloudList(url, signal);
  if (provider === "spotify") return loadSpotifyList({ url }, signal);
  if (provider === "youtube") return loadYouTubePlaylist(url, signal);
  if (provider === "bandcamp")
    return bandcampFanUrl(url) ? loadBandcampFan(url, signal) : loadBandcampAlbum(url, signal);
  if (provider === "raiplay") return loadRaiPlayProgramme(url, signal);
  if (provider === "streamingcommunity") return streamingCommunityList(url, signal);
  if (provider === "movies123") return loadMovies123List(url, signal);
  if (provider === "animesaturn") return loadAnimeSaturnList(url, signal);
  if (provider === "animeunity") return loadAnimeUnityList(url, signal);
  if (provider === "mixcloud") return loadMixcloudList(url, signal);
  if (provider === "archives") return loadArchiveList(url, signal);
  const page = await browseTwitch({ url }, signal);
  const items = page.items.filter((item) => item.kind === "media");
  if (!items.length) throw new ProviderError("Couch can't play this Twitch list.", 404);
  return { ...page, items };
}

/** Play all's list as soon as it can start: a Bandcamp fan's comes with its first albums, and `more` for the rest. */
export function startProviderList(
  provider: ProviderId,
  url: string,
  signal?: AbortSignal,
): Promise<ProviderPage & { more?: Promise<FanListRest> }> {
  if (provider === "bandcamp" && bandcampFanUrl(url)) return startBandcampFan(url, signal);
  return loadProviderList(provider, url, signal);
}

export function createProviders({
  databasePath,
  onChange = () => {},
  streamingCommunityOrigin = async () => defaultStreamingCommunityOrigin,
  browse = adapters(streamingCommunityOrigin),
  liveChannels = liveTwitchChannels,
}: {
  databasePath: string;
  onChange?: () => void;
  streamingCommunityOrigin?: () => Promise<string>;
  browse?: Record<ProviderId, Adapter>;
  liveChannels?: typeof liveTwitchChannels;
}) {
  const db = openDatabase(databasePath, { timeout: 2_000 });
  db.exec(
    "CREATE TABLE IF NOT EXISTS provider_favorites (id TEXT PRIMARY KEY, item TEXT NOT NULL)",
  );
  if (
    !db
      .query<{ name: string }, []>("PRAGMA table_info(provider_favorites)")
      .all()
      .some((column) => column.name === "position")
  ) {
    db.transaction(() => {
      db.exec("ALTER TABLE provider_favorites ADD COLUMN position INTEGER NOT NULL DEFAULT 0");
      // Existing installs keep their newest-first reading order as the start order.
      const rows = db
        .query<{ id: string }, []>("SELECT id FROM provider_favorites ORDER BY rowid DESC")
        .all();
      for (const [index, row] of rows.entries())
        db.query("UPDATE provider_favorites SET position = ? WHERE id = ?").run(index + 1, row.id);
    })();
  }
  rememberSavedAt(db, "provider_favorites");
  const cache = new Map<string, { page: ProviderPage; expires: number }>();
  // Saved Twitch channels say whether they are live now. Twitch is asked at most every 20 s and nobody waits for it: the
  // list says what it last answered, and what changed since comes as a change. Unanswered, they are as they were saved.
  let asked: { key: string; expires: number } | null = null;
  let channels: Awaited<ReturnType<typeof liveChannels>> = new Map();
  function liveNow(items: ProviderItem[]) {
    const key = JSON.stringify(
      items
        .filter((item) => item.provider === "twitch" && item.kind === "channel")
        .map((item) => item.url)
        .sort(),
    );
    if (key === "[]") return items;
    if (asked?.key !== key || asked.expires < Date.now()) {
      asked = { key, expires: Date.now() + 20_000 };
      void liveChannels(items, AbortSignal.any([AbortSignal.timeout(3_000), shutdown.signal]))
        .catch((): typeof channels => new Map())
        .then((now) => {
          if (closed || JSON.stringify([...now]) === JSON.stringify([...channels])) return;
          channels = now;
          onChange();
        });
    }
    return items.map((item) =>
      item.provider === "twitch" && channels.has(item.url)
        ? { ...item, ...channels.get(item.url) }
        : item,
    );
  }
  const pending = new Map<
    string,
    { promise: Promise<ProviderPage>; controller: AbortController; waiters: number }
  >();
  const shutdown = new AbortController();
  const waiting: Array<() => void> = [];
  let active = 0;
  let closed = false;
  // Counts distinct upstream work, including canceled work still settling. Past the limit a read waits in line; one
  // canceled there asks nobody when its turn comes, and passes it on.
  function takeTurn() {
    if (active < maxReads) {
      active++;
      return Promise.resolve();
    }
    const turn = Promise.withResolvers<void>();
    waiting.push(turn.resolve);
    return turn.promise;
  }
  function endTurn() {
    const next = waiting.shift();
    if (next) next();
    else active--;
  }
  const wrongMethod = (allow: string) =>
    Response.json({ error: "Method not allowed." }, { status: 405, headers: { Allow: allow } });
  function cachedItem(
    url: string,
    collection?: Pick<NonNullable<ProviderItem["collection"]>, "url" | "index">,
  ): ProviderItem | undefined {
    for (const { page, expires } of [...cache.values()].reverse()) {
      if (expires > Date.now()) {
        const item = page.items.find(
          (item) =>
            item.kind === "media" &&
            item.url === url &&
            (!collection ||
              (item.collection?.url === collection.url &&
                item.collection.index === collection.index)),
        );
        if (item) return item;
      }
    }
  }

  // Repair only the saved channel the user opened; keep its chosen name and metadata.
  function normalizeChannelFavorite(provider: ProviderId, url: string, page: ProviderPage) {
    const resolved = page.item;
    if (
      provider !== "youtube" ||
      !url ||
      resolved?.provider !== "youtube" ||
      resolved.kind !== "channel" ||
      !/^https:\/\/www\.youtube\.com\/channel\/UC[A-Za-z0-9_-]{22}$/.test(resolved.url)
    )
      return;
    const id = providerItemId(provider, url);
    const row = db
      .query<{ item: string; position: number; savedAt: number | null }, [string]>(
        "SELECT item, position, savedAt FROM provider_favorites WHERE id = ?",
      )
      .get(id);
    if (!row) return;
    let previous: ProviderItem;
    try {
      previous = savedItem(JSON.parse(row.item));
    } catch {
      return;
    }
    if (previous.provider !== "youtube" || previous.kind !== "channel") return;
    const canonical = savedItem(resolved);
    const other =
      canonical.id === id
        ? null
        : db
            .query<{ item: string }, [string]>("SELECT item FROM provider_favorites WHERE id = ?")
            .get(canonical.id);
    let existing: ProviderItem | undefined;
    try {
      if (other) existing = savedItem(JSON.parse(other.item));
    } catch {
      /* Ignore an unusable duplicate. */
    }
    const title = youtubeChannelTitle(
      [previous.url, canonical.url],
      previous.title,
      canonical.title,
    );
    const item = savedItem({
      ...canonical,
      ...previous,
      ...existing,
      url: canonical.url,
      title: existing ? youtubeChannelTitle(existing.url, existing.title, title) : title,
    });
    if (item.id === id && item.title === previous.title) return;
    db.transaction(() => {
      if (item.id !== id) db.query("DELETE FROM provider_favorites WHERE id = ?").run(id);
      db.query(
        "INSERT INTO provider_favorites (id, item, position, savedAt) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET item = excluded.item",
      ).run(item.id, JSON.stringify(item), row.position, row.savedAt);
    })();
    onChange();
  }

  const favorites = () =>
    db
      .query<{ item: string }, []>("SELECT item FROM provider_favorites ORDER BY position, rowid")
      .all()
      .flatMap((row) => {
        try {
          return [savedItem(JSON.parse(row.item))];
        } catch {
          return [];
        }
      });

  // YouTube's feeds go down all at once: after one fails the other channels don't ask for theirs in vain that hour.
  let feedsRestUntil = 0;
  const feed = (url: string, signal: AbortSignal) =>
    newestYouTube(url, withDeadline(signal, newestTime)).catch((error): ProviderItem[] => {
      signal.throwIfAborted();
      const isGone = error instanceof ProviderError && error.status === 404;
      if (!isGone) feedsRestUntil = Date.now() + 60 * 60_000;
      return [];
    });

  return {
    /** Takes several out at once (saved.ts). */
    take(asked: Parameters<Take>[0]) {
      const taken = takeRows(db, "provider_favorites", asked);
      if (!taken) return;
      onChange();
      return {
        count: taken.count,
        putBack: () => {
          taken.putBack();
          onChange();
        },
      };
    },
    cachedItem,
    /** The saved pages that publish: a channel, an artist, a show or a programme, not an album or a playlist. */
    publishers: () =>
      favorites().filter(
        (item) =>
          (["youtube", "bandcamp"].includes(item.provider) && item.kind === "channel") ||
          (["soundcloud", "mixcloud", "archives"].includes(item.provider) &&
            item.kind !== "media") ||
          (item.provider === "raiplay" && item.kind === "collection" && !pageSection(item)),
      ),
    /** What a saved page published last. */
    async latest({ provider, url }: ProviderItem, signal: AbortSignal): Promise<Latest> {
      const page = (url: string) => browse[provider]({ url }, withDeadline(signal, newestTime));
      const media = (items: ProviderItem[]) => items.filter((item) => item.kind === "media");
      if (provider === "youtube") {
        const dated = feedsRestUntil > Date.now() ? [] : await feed(url, signal);
        // A feed is shorter than the list, so neither says that the other's are all there is.
        const items = dated.length ? dated : media((await page(`${url}/videos`)).items);
        return { items, isWhole: false };
      }
      const all = await page(url);
      // A programme's episodes are in its latest season.
      const part = provider === "raiplay" ? newestPart(all) : undefined;
      const list = part ? await page(part.url) : all;
      // A longer season can have its newest at its end, and RaiPlay gives it whole.
      const { items, nextCursor } =
        part && list.nextCursor
          ? await loadRaiPlayProgramme(part.url, withDeadline(signal, newestTime)).catch(() => list)
          : list;
      // An artist on Bandcamp publishes albums.
      return { items: provider === "bandcamp" ? items : media(items), isWhole: !nextCursor };
    },
    async handle(request: Request, authorize = () => {}): Promise<Response> {
      const { pathname, searchParams } = new URL(request.url);
      try {
        if (closed) throw new ProviderError("The provider catalog is closing.", 503);
        if (pathname === "/api/providers/favorites") {
          if (request.method === "GET")
            return Response.json({
              favorites: liveNow(favorites()),
              savedAt: savedTimes(db, "provider_favorites"),
            });
          if (request.method !== "POST") return wrongMethod("GET, POST");
          if (request.headers.get("Content-Type")?.split(";")[0]?.trim() !== "application/json")
            throw new ProviderError("Send a JSON object.", 400);
          const body: unknown = await request.json().catch(() => {
            throw new ProviderError("Invalid JSON body.", 400);
          });
          authorize();
          if (!Predicate.isObject(body)) throw new ProviderError("Send a JSON object.", 400);
          const item = savedItem(body.item);
          if (closed) throw new ProviderError("The provider catalog is closing.", 503);
          if (
            !db.query("SELECT 1 FROM provider_favorites WHERE id = ?").get(item.id) &&
            db
              .query<{ count: number }, []>("SELECT COUNT(*) AS count FROM provider_favorites")
              .get()!.count >= 500
          )
            throw new ProviderError("Saved is full (500). Remove something first.", 400);
          db.query(
            "INSERT INTO provider_favorites (id, item, savedAt, position) VALUES (?, ?, ?, (SELECT COALESCE(MIN(position), 1) - 1 FROM provider_favorites)) ON CONFLICT(id) DO UPDATE SET item = excluded.item",
          ).run(item.id, JSON.stringify(item), savedTime(body.savedAt));
          onChange();
          return Response.json({ item });
        }
        if (pathname === "/api/providers/favorites/reorder") {
          if (request.method !== "POST") return wrongMethod("POST");
          if (request.headers.get("Content-Type")?.split(";")[0]?.trim() !== "application/json")
            throw new ProviderError("Send a JSON object.", 400);
          const body: unknown = await request.json().catch(() => {
            throw new ProviderError("Invalid JSON body.", 400);
          });
          authorize();
          const order = Predicate.isObject(body) && Array.isArray(body.order) ? body.order : null;
          const ids = order?.every((id): id is string => typeof id === "string" && id.length <= 100)
            ? order
            : null;
          if (!ids || !ids.length || ids.length > 500 || new Set(ids).size !== ids.length)
            throw new ProviderError("Send the saved items in their new order.", 400);
          if (ids.some((id) => !db.query("SELECT 1 FROM provider_favorites WHERE id = ?").get(id)))
            throw new ProviderError("Saved items changed. Try the move again.", 409);
          db.transaction(() => {
            for (const [index, id] of ids.entries())
              db.query("UPDATE provider_favorites SET position = ? WHERE id = ?").run(
                index + 1,
                id,
              );
          })();
          onChange();
          return Response.json({ ok: true });
        }
        const favorite = /^\/api\/providers\/favorites\/([\w-]{1,100})$/.exec(pathname);
        if (favorite) {
          if (request.method !== "DELETE") return wrongMethod("DELETE");
          if (db.query("DELETE FROM provider_favorites WHERE id = ?").run(favorite[1]!).changes)
            onChange();
          return new Response(null, { status: 204 });
        }
        const preview = /^\/api\/providers\/streamingcommunity\/titles\/(\d{1,8})$/.exec(pathname);
        if (preview) {
          if (request.method !== "GET") return wrongMethod("GET");
          return Response.json(
            await streamingCommunityPreview(
              Number(preview[1]),
              await streamingCommunityOrigin(),
              AbortSignal.any([request.signal, shutdown.signal]),
            ),
          );
        }
        const match =
          /^\/api\/providers\/(youtube|twitch|raiplay|bandcamp|soundcloud|streamingcommunity|movies123|animesaturn|animeunity|mixcloud|archives|spotify)\/items$/.exec(
            pathname,
          );
        if (!match) return Response.json({ error: "Not found." }, { status: 404 });
        if (request.method !== "GET") return wrongMethod("GET");
        const provider = match[1] as ProviderId;
        const query = searchParams.get("q")?.trim() ?? "";
        const url = searchParams.get("url")?.trim() ?? "";
        const cursor = searchParams.get("cursor") ?? "";
        if (
          query.length > 200 ||
          url.length > 4096 ||
          cursor.length > 4096 ||
          [query, url, cursor].some((value) => /[\u0000-\u001f\u007f]/.test(value))
        )
          throw new ProviderError("This search is too long.", 400);
        const key = JSON.stringify([provider, query, url, cursor]);
        const cached = cache.get(key);
        if (cached && cached.expires > Date.now()) {
          normalizeChannelFavorite(provider, url, cached.page);
          return Response.json(cached.page);
        }
        // SoundCloud search already carries its complete public track metadata.
        // Opening Details mustn't resolve audio streams that playback will resolve afresh.
        const track =
          provider === "soundcloud" && url && !query && !cursor ? cachedItem(url) : undefined;
        if (track) return Response.json({ title: track.title, item: track, items: [track] });
        const callerSignal = AbortSignal.any([request.signal, shutdown.signal]);
        callerSignal.throwIfAborted();
        let work = pending.get(key);
        if (!work) {
          const controller = new AbortController();
          const signal = AbortSignal.any([controller.signal, shutdown.signal]);
          const read = async () => {
            signal.throwIfAborted();
            const page = await browse[provider](
              {
                ...(query ? { query } : {}),
                ...(url ? { url } : {}),
                ...(cursor ? { cursor } : {}),
              },
              signal,
            );
            signal.throwIfAborted();
            if (cache.size >= 100) cache.delete(cache.keys().next().value!);
            cache.set(key, {
              page,
              expires: Date.now() + (provider === "twitch" ? 20_000 : 60_000),
            });
            return page;
          };
          const promise = takeTurn()
            .then(() => read().finally(endTurn))
            .finally(() => {
              if (pending.get(key)?.controller === controller) pending.delete(key);
            });
          work = { promise, controller, waiters: 0 };
          pending.set(key, work);
        }
        work.waiters++;
        const canceled = Promise.withResolvers<never>();
        const cancel = () => canceled.reject(callerSignal.reason);
        callerSignal.addEventListener("abort", cancel, { once: true });
        if (callerSignal.aborted) cancel();
        try {
          const page = await Promise.race([work.promise, canceled.promise]);
          authorize();
          normalizeChannelFavorite(provider, url, page);
          return Response.json(page);
        } finally {
          callerSignal.removeEventListener("abort", cancel);
          if (--work.waiters === 0) {
            if (pending.get(key) === work) pending.delete(key);
            work.controller.abort();
          }
        }
      } catch (error) {
        if (error instanceof ProviderError || error instanceof ControllerError)
          return Response.json({ error: error.message }, { status: error.status });
        if (error instanceof ExtractionError)
          return Response.json({ error: error.message }, { status: 502 });
        if (error instanceof DOMException && error.name === "TimeoutError")
          return Response.json(
            { error: "The website took too long to answer. Try again." },
            { status: 502 },
          );
        return Response.json({ error: "Couch couldn't load this. Try again." }, { status: 502 });
      }
    },
    close() {
      if (closed) return;
      closed = true;
      shutdown.abort();
      cache.clear();
      db.close();
    },
  };
}
