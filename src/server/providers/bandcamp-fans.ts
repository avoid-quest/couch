import { Session, type SourceItem } from "@avoid.quest/sources";
import { Bandcamp } from "@avoid.quest/sources/bandcamp";
import { Effect } from "effect";
import { constVoid } from "effect/Function";

import {
  bandcampFanUrl,
  providerPageSize,
  type ProviderItem,
  type ProviderPage,
} from "../../shared/providers";
import { runtime } from "../runtime";
import {
  bandcampCover,
  invalidCatalogMessage,
  mapAlbumTracks,
  target,
  type Target,
} from "./bandcamp";
import {
  label,
  ProviderError,
  providerItemId,
  withDeadline,
  withProviderItem,
} from "./http";
import { providerFailure, withPageCache } from "./source";

type Fan = NonNullable<ReturnType<typeof bandcampFanUrl>>;
type Release = { item: ProviderItem; tracks: number };
const maxTracks = 500;
const loadTime = 30_000;
const loadCount = 100;
const albumLanes = 4;
const headAlbums = 4;
const spareReleases = 4;
export type FanListRest = { items: ProviderItem[]; short: boolean };

function headOf(releases: Release[]) {
  let albums = 0;
  const end = releases.findIndex(
    (release) => release.item.kind === "collection" && ++albums > headAlbums
  );
  return end === -1 ? releases : releases.slice(0, end);
}

function wanted(listed: Release[]) {
  let tracks = 0;
  for (const [index, release] of listed.entries()) {
    tracks += release.tracks;
    if (tracks >= maxTracks) return index + 1 + spareReleases;
  }
  return Infinity;
}

function lanes(count: number) {
  let running = 0;
  const waiting: (() => void)[] = [];
  return async <T>(task: () => Promise<T>, first = false): Promise<T> => {
    if (running < count) running++;
    else {
      const turn = Promise.withResolvers<void>();
      if (first) waiting.unshift(turn.resolve);
      else waiting.push(turn.resolve);
      await turn.promise;
    }
    try {
      return await task();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else running--;
    }
  };
}

const unavailable = () =>
  new ProviderError("Bandcamp didn't show this fan's page. Try again shortly.");

function fanRelease(entry: SourceItem): Release | null {
  let source: Target;
  try {
    source = target(entry.url);
  } catch {
    return null;
  }
  const title = label(entry.title);
  const expected =
    entry.kind === "album"
      ? "album"
      : entry.kind === "track"
        ? "track"
        : undefined;
  if (!title || !expected || source.kind !== expected) return null;
  const band = label(entry.creator?.name) ?? label(entry.subtitle);
  const image = bandcampCover(entry);
  const streamed = entry.type === "collection" ? entry.count : undefined;
  return {
    item: {
      id: providerItemId("bandcamp", source.url),
      provider: "bandcamp",
      kind: source.kind === "album" ? "collection" : "media",
      title,
      url: source.url,
      ...(band
        ? {
            subtitle: band,
            creator: { title: band, url: `https://${source.host}/` },
          }
        : {}),
      ...image,
    },
    tracks:
      source.kind === "album" &&
      typeof streamed === "number" &&
      Number.isSafeInteger(streamed)
        ? Math.max(1, streamed)
        : 1,
  };
}

const releases = (entries: readonly SourceItem[]) =>
  entries
    .map(fanRelease)
    .filter((release): release is Release => release !== null);

const lane = lanes(albumLanes);

async function firstPage(fan: Fan, limit: number, signal?: AbortSignal) {
  const read = Effect.all({
    info: Bandcamp.get(fan.url),
    page: Bandcamp.list(fan.url, { limit }),
  }).pipe(
    withPageCache,
    Effect.provide(Session.layer),
    Effect.mapError(unavailable)
  );
  const { info, page } = await runtime
    .runPromise(read, { signal })
    .catch(providerFailure(signal));
  return {
    title: label(info.title) ?? `${fan.fan}'s ${fan.list}`,
    releases: releases(page.items),
    ...(page.nextCursor ? { nextCursor: page.nextCursor } : {}),
  };
}

async function nextPage(
  fan: Fan,
  cursor: string,
  count: number,
  signal?: AbortSignal
) {
  const read = Bandcamp.list(fan.url, { cursor, limit: count }).pipe(
    Effect.mapError((failure) =>
      failure._tag === "InvalidInput"
        ? new ProviderError("This page is too old. Open it again.", 400)
        : unavailable()
    )
  );
  const page = await runtime
    .runPromise(read, { signal })
    .catch(providerFailure(signal));
  return {
    releases: releases(page.items),
    ...(page.nextCursor ? { nextCursor: page.nextCursor } : {}),
  };
}

export async function browseBandcampFan(
  url: string,
  cursor?: string,
  signal?: AbortSignal
): Promise<ProviderPage> {
  const fan = bandcampFanUrl(url);
  if (!fan)
    throw new ProviderError(
      "Enter a Bandcamp fan's collection or wishlist link.",
      400
    );
  const page =
    cursor === undefined
      ? await firstPage(fan, providerPageSize, signal)
      : await nextPage(fan, cursor, providerPageSize, signal);
  const { releases: listed, ...rest } = page;
  const result = { ...rest, items: listed.map((release) => release.item) };
  return cursor === undefined
    ? withProviderItem("bandcamp", fan.url, "collection", result)
    : result;
}

async function readAlbum(
  album: ProviderItem,
  deadline: AbortSignal,
  caller: AbortSignal | undefined,
  first: boolean
): Promise<readonly [string, ProviderItem[]] | undefined> {
  if (deadline.aborted) return;
  let source: Target;
  try {
    source = target(album.url);
  } catch {
    return;
  }
  if (source.kind !== "album") return;
  try {
    const info = await lane(
      () =>
        runtime
          .runPromise(Bandcamp.get(source.url), { signal: deadline })
          .catch(providerFailure(deadline, invalidCatalogMessage)),
      first
    );
    if (info.type !== "collection") return;
    const { thumbnail, images } = album.thumbnail ? album : bandcampCover(info);
    const albumArtist =
      album.subtitle ?? label(info.creator?.name) ?? label(info.subtitle);
    const tracks = mapAlbumTracks(
      source,
      info.items,
      album.title,
      { thumbnail, images },
      albumArtist
    );
    if (!tracks.length) return;
    return [album.url, tracks];
  } catch (error) {
    caller?.throwIfAborted();
    if (deadline.aborted || error instanceof ProviderError) return;
    throw error;
  }
}

const expand = (chosen: Release[], tracks: Map<string, ProviderItem[]>) =>
  chosen.flatMap(({ item }) =>
    item.kind === "media" ? [item] : (tracks.get(item.url) ?? [])
  );
const albumsOf = (chosen: Release[]) =>
  chosen.flatMap(({ item }) => (item.kind === "collection" ? [item] : []));

async function readAlbums(
  albums: ProviderItem[],
  deadline: AbortSignal,
  caller: AbortSignal | undefined,
  first = false
) {
  const entries = await Promise.all(
    albums.map((album) => readAlbum(album, deadline, caller, first))
  );
  return new Map(
    entries.filter(
      (entry): entry is readonly [string, ProviderItem[]] => entry !== undefined
    )
  );
}

export async function startBandcampFan(
  url: string,
  signal?: AbortSignal
): Promise<ProviderPage & { more?: Promise<FanListRest> }> {
  const fan = bandcampFanUrl(url);
  if (!fan)
    throw new ProviderError(
      "Enter a Bandcamp fan's collection or wishlist link.",
      400
    );
  const deadline = withDeadline(signal, loadTime);
  const first = await firstPage(fan, loadCount, deadline);
  const head = headOf(first.releases);
  const headRead = readAlbums(albumsOf(head), deadline, signal, true);
  const rest = (async () => {
    const listed = [...first.releases];
    let cursor = first.nextCursor;
    while (cursor && listed.length < wanted(listed)) {
      const after = cursor;
      let page;
      try {
        // oxlint-disable-next-line no-await-in-loop -- each page names the next
        page = await lane(() => nextPage(fan, after, loadCount, deadline));
      } catch (error) {
        signal?.throwIfAborted();
        if (deadline.aborted || error instanceof ProviderError) break;
        throw error;
      }
      if (!page.releases.length) break;
      listed.push(...page.releases);
      cursor = page.nextCursor;
    }
    const chosen = listed.slice(head.length, wanted(listed));
    const tracks = await readAlbums(albumsOf(chosen), deadline, signal);
    signal?.throwIfAborted();
    return {
      chosen,
      tracks,
      unread: !!cursor || head.length + chosen.length < listed.length,
    };
  })();
  rest.catch(constVoid);
  const headTracks = await headRead;
  signal?.throwIfAborted();
  const items = expand(head, headTracks).slice(0, maxTracks);
  const more = rest.then(({ chosen, tracks, unread }) => {
    const later = expand(chosen, tracks).slice(0, maxTracks - items.length);
    const missed = [...albumsOf(head), ...albumsOf(chosen)].some(
      (album) => !headTracks.has(album.url) && !tracks.has(album.url)
    );
    return {
      items: later,
      short: items.length + later.length < maxTracks && (unread || missed),
    };
  });
  if (items.length) return { title: first.title, items, more };
  const { items: later } = await more;
  if (!later.length)
    throw new ProviderError("This Bandcamp fan page has no public tracks.");
  return { title: first.title, items: later };
}

export async function loadBandcampFan(
  url: string,
  signal?: AbortSignal
): Promise<ProviderPage> {
  const { more, ...page } = await startBandcampFan(url, signal);
  if (!more) return page;
  const rest = await more;
  return { ...page, items: [...page.items, ...rest.items] };
}
