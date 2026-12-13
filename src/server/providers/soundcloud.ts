import { SourceRequestConfig, type SourceItem } from "@avoid.quest/sources";
import { SoundCloud } from "@avoid.quest/sources/soundcloud";
import { Effect } from "effect";
import {
  publicProviderMediaUrl,
  soundCloudListUrl,
  type BrowseRequest,
  type ProviderItem,
  type ProviderPage,
} from "../../shared/providers";
import { label, ProviderError, withProviderItem } from "./http";
import { runSource, sourceItem } from "./source";

const pageSize = 24;
const maxOffset = 2400;
const maxList = 500;
// SoundCloud API v2 returns at most 50 items per user stream request.
const listPage = 50;
const listTime = 30_000;
// Sparse profiles can lead with geo-blocked or private entries; skip up to five empty pages per request.
const maxEmptyHops = 5;
const maxLoadHops = 20;
const soundCloudHosts = ["soundcloud.com", "www.soundcloud.com", "m.soundcloud.com"];
const soundCloudThumb = /^https:\/\/[a-z0-9-]+\.sndcdn\.com\/[^\s\\]*$/;
const offsetPattern = /^(?:0|[1-9]\d{0,3})$/;
const profileCursorPattern =
  /^(0|[1-9]\d{0,3})\/((?:cursor|offset):[^\u0000-\u001f\u007f]{1,240})$/;

const invalidCatalog = () => new ProviderError("SoundCloud returned invalid catalog information.");
const invalidPage = () => new ProviderError("Invalid SoundCloud page. Start a new search.", 400);

function trackUrl(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length > 2048 || /[\u0000-\u0020\u007f\\]/.test(value))
    return;
  try {
    const url = new URL(value);
    if (!soundCloudHosts.includes(url.hostname) || url.searchParams.has("secret_token")) return;
    url.search = "";
    url.hash = "";
    return publicProviderMediaUrl(url.href);
  } catch {
    return;
  }
}

function safeThumb(value: string | undefined): string | undefined {
  return value && value.length <= 2048 && soundCloudThumb.test(value) ? value : undefined;
}

function trackRow(
  value: SourceItem,
  collection?: { title: string; url: string; index: number },
): ProviderItem | null {
  if (value.type !== "media") return null;
  const url = trackUrl(value.url);
  if (!url) return null;
  const row = sourceItem("soundcloud", { ...value, url });
  row.thumbnail = safeThumb(row.thumbnail);
  if (row.creator && !soundCloudListUrl(row.creator.url)) delete row.creator;
  if (collection) row.collection = collection;
  return row;
}

function parseCursor(
  cursor: string | undefined,
  allowProfileToken: boolean,
): { offset: number; token?: string } {
  if (cursor === undefined) return { offset: 0 };
  if (offsetPattern.test(cursor)) {
    const offset = Number(cursor);
    if (offset > maxOffset || offset % pageSize !== 0) throw invalidPage();
    return { offset };
  }
  if (allowProfileToken) {
    const match = profileCursorPattern.exec(cursor);
    if (match) {
      const offset = Number(match[1]);
      if (offset === 0 || offset > maxOffset || offset % pageSize !== 0) throw invalidPage();
      return { offset, token: match[2] };
    }
  }
  throw invalidPage();
}

function runSoundCloud<A>(
  operation: Parameters<typeof runSource<A>>[0],
  signal?: AbortSignal,
  request?: typeof fetch,
) {
  return runSource(operation, signal, request).catch((error) => {
    signal?.throwIfAborted();
    if (
      error instanceof ProviderError &&
      error.message === "The provider changed this page or it is unavailable."
    )
      throw invalidCatalog();
    throw error;
  });
}

function withListCache<A>(operation: Parameters<typeof runSource<A>>[0]) {
  return operation.pipe(
    Effect.updateService(SourceRequestConfig, (config) => ({ ...config, cacheTtlMs: 30_000 })),
  );
}

function mapListMeta(entity: Extract<SourceItem, { type: "collection" }>) {
  return {
    title: label(entity.title) ?? "SoundCloud",
    subtitle: label(entity.subtitle, 300),
    description: label(entity.description, 2000),
    thumbnail: safeThumb(entity.images?.[0]?.url),
  };
}

export function createSoundCloudBrowser(request?: typeof fetch) {
  return async function browseSoundCloud(
    browse: BrowseRequest,
    signal?: AbortSignal,
  ): Promise<ProviderPage> {
    signal?.throwIfAborted();
    if (
      browse.query !== undefined &&
      (typeof browse.query !== "string" ||
        browse.query.length > 200 ||
        /[\u0000-\u001f\u007f]/.test(browse.query))
    )
      throw new ProviderError("Enter a SoundCloud search of at most 200 characters.", 400);
    const query = browse.query?.trim() ?? "";
    const link = browse.url ?? (/^https?:\/\//i.test(query) ? query : undefined);
    const url = link === undefined ? undefined : trackUrl(link);
    const list = link === undefined || url ? undefined : soundCloudListUrl(link);
    const isProfile = list !== undefined && !/\/sets\//.test(new URL(list).pathname);
    const { offset, token } = parseCursor(browse.cursor, isProfile);
    if (link !== undefined && !url && !list)
      throw new ProviderError("Enter a public SoundCloud track, set or profile link.", 400);

    if (list) {
      const page = await runSoundCloud(
        withListCache(
          Effect.gen(function* () {
            const entity = yield* SoundCloud.get(list);
            if (entity.type !== "collection") return null;
            const meta = mapListMeta(entity);
            if (entity.kind === "playlist") {
              const all = (entity.items ?? []).flatMap((entry) => trackRow(entry) ?? []);
              const items = all.slice(offset, offset + pageSize).map((row, index) => ({
                ...row,
                collection: { title: meta.title, url: list, index: offset + index },
              }));
              const count =
                typeof entity.count === "number" && entity.count >= 0 ? entity.count : all.length;
              const nextCursor =
                offset + pageSize < all.length && offset < maxOffset
                  ? String(offset + pageSize)
                  : undefined;
              return { ...meta, count, items, nextCursor };
            }
            if (token !== undefined || offset === 0) {
              let cursor = token;
              const rows: ProviderItem[] = [];
              for (let hop = 0; hop < maxEmptyHops; hop++) {
                const part = yield* SoundCloud.list(list, {
                  filter: "all",
                  limit: pageSize,
                  cursor,
                });
                for (const entry of part.items) {
                  const row = trackRow(entry);
                  if (row) rows.push(row);
                }
                cursor = part.nextCursor;
                if (rows.length > 0 || !cursor) break;
              }
              const items = rows.map((row, index) => ({
                ...row,
                collection: { title: meta.title, url: list, index: offset + index },
              }));
              const nextCursor =
                cursor && offset + pageSize <= maxOffset
                  ? `${offset + pageSize}/${cursor}`
                  : undefined;
              return { ...meta, items, nextCursor };
            }
            let cursor: string | undefined;
            const collected: ProviderItem[] = [];
            const maxHops = Math.ceil((offset + pageSize) / listPage) + maxEmptyHops;
            for (let hop = 0; hop < maxHops && collected.length <= offset + pageSize; hop++) {
              const part = yield* SoundCloud.list(list, {
                filter: "all",
                limit: listPage,
                cursor,
              });
              for (const entry of part.items) {
                const row = trackRow(entry);
                if (row) collected.push(row);
              }
              cursor = part.nextCursor;
              if (!cursor) break;
            }
            const items = collected.slice(offset, offset + pageSize).map((row, index) => ({
              ...row,
              collection: { title: meta.title, url: list, index: offset + index },
            }));
            const hasMore = collected.length > offset + pageSize || Boolean(cursor);
            const nextCursor =
              hasMore && offset + pageSize <= maxOffset ? String(offset + pageSize) : undefined;
            return { ...meta, items, nextCursor };
          }),
        ),
        signal,
        request,
      );
      if (!page) throw invalidCatalog();
      return withProviderItem("soundcloud", list, "collection", page);
    }

    if (offset && (url || !query)) throw invalidPage();
    if (!url && !query) return { title: "SoundCloud", items: [] };

    if (url) {
      const track = await runSoundCloud(SoundCloud.get(url), signal, request);
      const row = trackRow(track);
      if (!row || row.url !== url)
        throw new ProviderError("SoundCloud returned invalid track information.");
      return { title: row.title, item: row, items: [row] };
    }

    const page = await runSoundCloud(
      SoundCloud.search(query, { limit: pageSize, cursor: browse.cursor }),
      signal,
      request,
    );
    const items = page.items.flatMap((entry) => trackRow(entry) ?? []);
    return {
      title: "SoundCloud",
      items,
      nextCursor: offset < maxOffset ? page.nextCursor : undefined,
    };
  };
}

/** A set's or profile's tracks to queue: the first 500 (Couch's queue limit) of a longer list. */
export function createSoundCloudListLoader(request?: typeof fetch) {
  return async (url: string, signal?: AbortSignal): Promise<ProviderPage> => {
    const list = soundCloudListUrl(url);
    if (!list)
      throw new ProviderError("Choose a SoundCloud set or profile link to queue its tracks.", 400);
    const deadline = AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(listTime)]);
    const result = await runSoundCloud(
      withListCache(
        Effect.gen(function* () {
          const entity = yield* SoundCloud.get(list);
          if (entity.type !== "collection") return null;
          const title = label(entity.title) ?? "SoundCloud";
          if (entity.kind === "playlist") {
            const all = (entity.items ?? []).flatMap((entry) => trackRow(entry) ?? []);
            const items = all.slice(0, maxList).map((row, index) => ({
              ...row,
              collection: { title, url: list, index },
            }));
            const count =
              typeof entity.count === "number" && entity.count >= 0 ? entity.count : all.length;
            return { title, count, items };
          }
          let cursor: string | undefined;
          const collected: ProviderItem[] = [];
          for (let hop = 0; hop < maxLoadHops && collected.length < maxList; hop++) {
            const part = yield* SoundCloud.list(list, {
              filter: "all",
              limit: listPage,
              cursor,
            });
            for (const entry of part.items) {
              const row = trackRow(entry);
              if (row) collected.push(row);
            }
            cursor = part.nextCursor;
            if (!cursor) break;
          }
          const items = collected.slice(0, maxList).map((row, index) => ({
            ...row,
            collection: { title, url: list, index },
          }));
          return { title, count: items.length, items };
        }),
      ),
      deadline,
      request,
    );
    if (!result) throw invalidCatalog();
    if (!result.items.length) throw new ProviderError("This SoundCloud list has no public tracks.");
    return result;
  };
}

export const browseSoundCloud = createSoundCloudBrowser();
export const loadSoundCloudList = createSoundCloudListLoader();
