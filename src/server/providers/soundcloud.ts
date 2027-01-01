import type { SourceItem } from "@avoid.quest/sources";
import { SoundCloud } from "@avoid.quest/sources/soundcloud";
import { Effect } from "effect";

import {
  listsPageUrl,
  publicProviderMediaUrl,
  soundCloudListUrl,
  type BrowseRequest,
  type ProviderItem,
  type ProviderPage,
} from "../../shared/providers";
import { runtime } from "../runtime";
import { label, ProviderError, withDeadline, withProviderItem } from "./http";
import {
  browseLists,
  providerFailure,
  sourceItem,
  withPageCache,
} from "./source";

const pageSize = 24;
const maxOffset = 2400;
const maxList = 500;
const listPage = 50;
const listTime = 30_000;
const maxEmptyHops = 5;
const maxLoadHops = 20;
const soundCloudHosts = [
  "soundcloud.com",
  "www.soundcloud.com",
  "m.soundcloud.com",
];
const soundCloudThumb = /^https:\/\/[a-z0-9-]+\.sndcdn\.com\/[^\s\\]*$/u;
const offsetPattern = /^(?:0|[1-9]\d{0,3})$/u;
const profileCursorPattern =
  /^(?<offset>0|[1-9]\d{0,3})\/(?<token>(?:cursor|offset):[^\u0000-\u001f\u007f]{1,240})$/u;

const invalidCatalogMessage =
  "SoundCloud sent something Couch can't read. Try again.";
const invalidCatalog = () => new ProviderError(invalidCatalogMessage);
const invalidPage = () =>
  new ProviderError("This page is too old. Search again.", 400);

function trackUrl(value: unknown): string | undefined {
  if (
    typeof value !== "string" ||
    value.length > 2048 ||
    /[\u0000-\u0020\u007f\\]/u.test(value)
  )
    return;
  try {
    const url = new URL(value);
    if (
      !soundCloudHosts.includes(url.hostname) ||
      url.searchParams.has("secret_token")
    )
      return;
    url.search = "";
    url.hash = "";
    return publicProviderMediaUrl(url.href);
  } catch {}
}

function safeThumb(value: string | undefined): string | undefined {
  return value && value.length <= 2048 && soundCloudThumb.test(value)
    ? value
    : undefined;
}

function trackRow(
  value: SourceItem,
  collection?: { title: string; url: string; index: number }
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
  allowProfileToken: boolean
): { offset: number; token?: string } {
  if (cursor === undefined) return { offset: 0 };
  if (offsetPattern.test(cursor)) {
    const offset = Number(cursor);
    if (offset > maxOffset || offset % pageSize !== 0) throw invalidPage();
    return { offset };
  }
  if (allowProfileToken) {
    const page = profileCursorPattern.exec(cursor)?.groups;
    if (page) {
      const offset = Number(page.offset);
      if (offset === 0 || offset > maxOffset || offset % pageSize !== 0)
        throw invalidPage();
      return { offset, token: page.token };
    }
  }
  throw invalidPage();
}

function withCollectionIndex(
  rows: readonly ProviderItem[],
  title: string,
  url: string,
  offset: number
): ProviderItem[] {
  return rows.map((row, index) => ({
    ...row,
    collection: { title, url, index: offset + index },
  }));
}

function playlistTrackRows(
  entries: readonly SourceItem[],
  title: string,
  url: string,
  fallbackStart: number
): ProviderItem[] {
  const rows: ProviderItem[] = [];
  for (const [position, entry] of entries.entries()) {
    const index =
      entry.type === "media" &&
      typeof entry.parent?.index === "number" &&
      Number.isInteger(entry.parent.index) &&
      entry.parent.index >= 0
        ? entry.parent.index
        : fallbackStart + position;
    const row = trackRow(entry, { title, url, index });
    if (row) rows.push(row);
  }
  return rows;
}

const collectProfileTracks = Effect.fnUntraced(function* (
  list: string,
  maxHops: number,
  targetCount: number,
  limit: number = listPage,
  initialCursor?: string
) {
  let cursor = initialCursor;
  const collected: ProviderItem[] = [];
  const filter = /^\/[^/]+$/u.test(new URL(list).pathname) ? "all" : undefined;
  for (let hop = 0; hop < maxHops && collected.length < targetCount; hop++) {
    const part = yield* SoundCloud.list(list, {
      filter,
      limit: Math.min(limit, targetCount - collected.length),
      cursor,
    });
    for (const entry of part.items) {
      const row = trackRow(entry);
      if (row) collected.push(row);
    }
    cursor = part.nextCursor;
    if (!cursor) break;
  }
  return { collected, cursor };
});

function mapListMeta(entity: Extract<SourceItem, { type: "collection" }>) {
  return {
    title: label(entity.title) ?? "SoundCloud",
    subtitle: label(entity.subtitle, 300),
    description: label(entity.description, 2000),
    thumbnail: safeThumb(entity.images?.[0]?.url),
    images: entity.images,
  };
}

export async function browseSoundCloud(
  browse: BrowseRequest,
  signal?: AbortSignal
): Promise<ProviderPage> {
  signal?.throwIfAborted();
  const sets = browse.url && listsPageUrl(browse.url);
  if (sets)
    return browseLists("soundcloud", SoundCloud, sets, browse.cursor, signal);
  if (
    browse.query !== undefined &&
    (typeof browse.query !== "string" ||
      browse.query.length > 200 ||
      /[\u0000-\u001f\u007f]/u.test(browse.query))
  )
    throw new ProviderError(
      "Enter a SoundCloud search of at most 200 characters.",
      400
    );
  const query = browse.query?.trim() ?? "";
  const link = browse.url ?? (/^https?:\/\//iu.test(query) ? query : undefined);
  const url = link === undefined ? undefined : trackUrl(link);
  const list = link === undefined || url ? undefined : soundCloudListUrl(link);
  const isProfile =
    list !== undefined && !/\/sets\//u.test(new URL(list).pathname);
  const { offset, token } = parseCursor(browse.cursor, isProfile);
  if (link !== undefined && !url && !list)
    throw new ProviderError(
      "Enter a public SoundCloud track, set or profile link.",
      400
    );

  if (list) {
    const read = Effect.gen(function* () {
      const entity = yield* SoundCloud.get(list, { includeItems: false });
      if (entity.type !== "collection") return null;
      const meta = mapListMeta(entity);
      if (entity.kind === "playlist") {
        let currentOffset = offset;
        let items: ProviderItem[] = [];
        let nextCursor: string | undefined;
        let total: number | undefined;
        for (let hop = 0; hop < maxEmptyHops; hop++) {
          const part = yield* SoundCloud.list(list, {
            limit: pageSize,
            cursor: currentOffset > 0 ? String(currentOffset) : undefined,
          });
          total = part.total;
          items = playlistTrackRows(
            part.items,
            meta.title,
            list,
            currentOffset
          );
          const nextOffset = part.nextCursor
            ? Number(part.nextCursor)
            : undefined;
          nextCursor =
            nextOffset !== undefined &&
            Number.isInteger(nextOffset) &&
            nextOffset >= 0 &&
            nextOffset <= maxOffset &&
            nextOffset % pageSize === 0
              ? String(nextOffset)
              : undefined;
          if (items.length > 0 || !nextCursor) break;
          currentOffset = Number(nextCursor);
        }
        const count =
          typeof entity.count === "number" && entity.count >= 0
            ? entity.count
            : (total ?? items.length);
        return { ...meta, count, items, nextCursor };
      }
      if (token !== undefined || offset === 0) {
        const { collected, cursor } = yield* collectProfileTracks(
          list,
          maxEmptyHops,
          pageSize,
          pageSize,
          token
        );
        const items = withCollectionIndex(collected, meta.title, list, offset);
        const nextCursor =
          cursor && offset + pageSize <= maxOffset
            ? `${offset + pageSize}/${cursor}`
            : undefined;
        return { ...meta, items, nextCursor };
      }
      const maxHops = Math.ceil((offset + pageSize) / listPage) + maxEmptyHops;
      const { collected, cursor } = yield* collectProfileTracks(
        list,
        maxHops,
        offset + pageSize + 1
      );
      const items = withCollectionIndex(
        collected.slice(offset, offset + pageSize),
        meta.title,
        list,
        offset
      );
      const hasMore = collected.length > offset + pageSize || Boolean(cursor);
      const nextCursor =
        hasMore && offset + pageSize <= maxOffset
          ? String(offset + pageSize)
          : undefined;
      return { ...meta, items, nextCursor };
    }).pipe(withPageCache);
    const page = await runtime
      .runPromise(read, { signal })
      .catch(providerFailure(signal, invalidCatalogMessage));
    if (!page) throw invalidCatalog();
    return withProviderItem("soundcloud", list, "collection", page);
  }

  if (offset && (url || !query)) throw invalidPage();
  if (!url && !query) return { title: "SoundCloud", items: [] };

  if (url) {
    const read = SoundCloud.get(url);
    const track = await runtime
      .runPromise(read, { signal })
      .catch(providerFailure(signal, invalidCatalogMessage));
    const row = trackRow(track);
    if (!row || row.url !== url)
      throw new ProviderError(
        "SoundCloud sent something Couch can't read. Try again."
      );
    return { title: row.title, item: row, items: [row] };
  }

  const read = SoundCloud.search(query, {
    limit: pageSize,
    cursor: browse.cursor,
  });
  const page = await runtime
    .runPromise(read, { signal })
    .catch(providerFailure(signal, invalidCatalogMessage));
  const items = page.items.flatMap((entry) => trackRow(entry) ?? []);
  return {
    title: "SoundCloud",
    items,
    nextCursor: offset < maxOffset ? page.nextCursor : undefined,
  };
}

export async function loadSoundCloudList(
  url: string,
  signal?: AbortSignal
): Promise<ProviderPage> {
  const list = soundCloudListUrl(url);
  if (!list)
    throw new ProviderError(
      "Choose a SoundCloud set or profile link to queue its tracks.",
      400
    );
  const deadline = withDeadline(signal, listTime);
  const read = Effect.gen(function* () {
    const entity = yield* SoundCloud.get(list, { includeItems: false });
    if (entity.type !== "collection") return null;
    const title = label(entity.title) ?? "SoundCloud";
    if (entity.kind === "playlist") {
      const collected: ProviderItem[] = [];
      let cursor: string | undefined;
      let total: number | undefined;
      for (
        let hop = 0;
        hop < maxLoadHops && collected.length < maxList;
        hop++
      ) {
        const start = cursor ? Number(cursor) : 0;
        const part = yield* SoundCloud.list(list, {
          limit: Math.min(listPage, maxList - collected.length),
          cursor,
        });
        if (part.total !== undefined) total = part.total;
        collected.push(...playlistTrackRows(part.items, title, list, start));
        cursor = part.nextCursor;
        if (!cursor) break;
      }
      const items = collected.slice(0, maxList);
      const count =
        typeof entity.count === "number" && entity.count >= 0
          ? entity.count
          : (total ?? items.length);
      return { title, count, items };
    }
    const { collected } = yield* collectProfileTracks(
      list,
      maxLoadHops,
      maxList
    );
    const items = withCollectionIndex(
      collected.slice(0, maxList),
      title,
      list,
      0
    );
    return { title, count: items.length, items };
  }).pipe(withPageCache);
  const result = await runtime
    .runPromise(read, { signal: deadline })
    .catch(providerFailure(deadline, invalidCatalogMessage));
  if (!result) throw invalidCatalog();
  if (!result.items.length)
    throw new ProviderError("This SoundCloud list has no public tracks.");
  return result;
}
