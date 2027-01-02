import type {
  SourceError,
  SourceItem,
  SourceServices,
} from "@avoid.quest/sources";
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
import { label, ProviderError, withDeadline, withProviderItem } from "./http";
import { browseLists, readSource, sourceItem, withPageCache } from "./source";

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

const nextPlaylistOffset = (cursor: string | undefined) => {
  const offset = cursor ? Number(cursor) : undefined;
  return offset !== undefined &&
    Number.isInteger(offset) &&
    offset >= 0 &&
    offset <= maxOffset &&
    offset % pageSize === 0
    ? offset
    : undefined;
};

const playlistPage = Effect.fnUntraced(function* (
  list: string,
  title: string,
  start: number
) {
  let offset = start;
  for (let hop = 1; ; hop++) {
    const { total, items, nextCursor } = yield* SoundCloud.list(list, {
      limit: pageSize,
      cursor: offset > 0 ? String(offset) : undefined,
    });
    const rows = playlistTrackRows(items, title, list, offset);
    const next = nextPlaylistOffset(nextCursor);
    if (rows.length || next === undefined || hop === maxEmptyHops)
      return {
        total,
        items: rows,
        nextCursor: next === undefined ? undefined : String(next),
      };
    offset = next;
  }
});

const profilePage = Effect.fnUntraced(function* (
  list: string,
  title: string,
  offset: number,
  token: string | undefined
) {
  const next = offset + pageSize;
  if (token !== undefined || offset === 0) {
    const { collected, cursor } = yield* collectProfileTracks(
      list,
      maxEmptyHops,
      pageSize,
      pageSize,
      token
    );
    return {
      items: withCollectionIndex(collected, title, list, offset),
      nextCursor: cursor && next <= maxOffset ? `${next}/${cursor}` : undefined,
    };
  }
  const { collected, cursor } = yield* collectProfileTracks(
    list,
    Math.ceil(next / listPage) + maxEmptyHops,
    next + 1
  );
  const hasMore = collected.length > next || !!cursor;
  return {
    items: withCollectionIndex(
      collected.slice(offset, next),
      title,
      list,
      offset
    ),
    nextCursor: hasMore && next <= maxOffset ? String(next) : undefined,
  };
});

const listPageOf = Effect.fnUntraced(function* (
  list: string,
  { offset, token }: ReturnType<typeof parseCursor>
) {
  const entity = yield* SoundCloud.get(list, { includeItems: false });
  if (entity.type !== "collection") return null;
  const meta = mapListMeta(entity);
  if (entity.kind !== "playlist")
    return {
      ...meta,
      ...(yield* profilePage(list, meta.title, offset, token)),
    };
  const { total, items, nextCursor } = yield* playlistPage(
    list,
    meta.title,
    offset
  );
  const count =
    typeof entity.count === "number" && entity.count >= 0
      ? entity.count
      : (total ?? items.length);
  return { ...meta, count, items, nextCursor };
}, withPageCache);

const ask = <Value>(
  read: Effect.Effect<Value, SourceError, SourceServices>,
  signal?: AbortSignal
) => readSource(read, signal, invalidCatalogMessage);

async function trackPage(
  url: string,
  signal?: AbortSignal
): Promise<ProviderPage> {
  const row = trackRow(await ask(SoundCloud.get(url), signal));
  if (!row || row.url !== url) throw invalidCatalog();
  return { title: row.title, item: row, items: [row] };
}

function askedQuery(query: unknown = "") {
  if (
    typeof query !== "string" ||
    query.length > 200 ||
    /[\u0000-\u001f\u007f]/u.test(query)
  )
    throw new ProviderError(
      "Enter a SoundCloud search of at most 200 characters.",
      400
    );
  return query.trim();
}

function askedLink({ url, query }: BrowseRequest) {
  const link =
    url ?? (query && /^https?:\/\//iu.test(query) ? query : undefined);
  if (link === undefined) return {};
  const track = trackUrl(link);
  return track ? { link, track } : { link, list: soundCloudListUrl(link) };
}

export async function browseSoundCloud(
  browse: BrowseRequest,
  signal?: AbortSignal
): Promise<ProviderPage> {
  signal?.throwIfAborted();
  const sets = browse.url && listsPageUrl(browse.url);
  if (sets)
    return browseLists("soundcloud", SoundCloud, sets, browse.cursor, signal);
  const query = askedQuery(browse.query);
  const { link, track, list } = askedLink({ url: browse.url, query });
  const isProfile = !!list && !/\/sets\//u.test(new URL(list).pathname);
  const place = parseCursor(browse.cursor, isProfile);
  if (link !== undefined && !track && !list)
    throw new ProviderError(
      "Enter a public SoundCloud track, set or profile link.",
      400
    );
  if (list) {
    const page = await ask(listPageOf(list, place), signal);
    if (!page) throw invalidCatalog();
    return withProviderItem("soundcloud", list, "collection", page);
  }
  const { offset } = place;
  if (offset && (track || !query)) throw invalidPage();
  if (track) return trackPage(track, signal);
  if (!query) return { title: "SoundCloud", items: [] };
  const page = await ask(
    SoundCloud.search(query, { limit: pageSize, cursor: browse.cursor }),
    signal
  );
  return {
    title: "SoundCloud",
    items: page.items.flatMap((entry) => trackRow(entry) ?? []),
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
  const result = await ask(read, deadline);
  if (!result) throw invalidCatalog();
  if (!result.items.length)
    throw new ProviderError("This SoundCloud list has no public tracks.");
  return result;
}
