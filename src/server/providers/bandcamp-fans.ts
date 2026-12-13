import type { SourceItem } from "@avoid.quest/sources";
import { Bandcamp } from "@avoid.quest/sources/bandcamp";
import { Effect } from "effect";
import {
  bandcampFanUrl,
  providerPageSize,
  type ProviderItem,
  type ProviderPage,
} from "../../shared/providers";
import { bcbitsImage, reusePageFetch, runBandcamp, target, type Target } from "./bandcamp";
import { label, ProviderError, providerItemId, withProviderItem } from "./http";

type Fan = NonNullable<ReturnType<typeof bandcampFanUrl>>;
/** A release on a fan's list, with how many tracks Bandcamp says it streams. */
type Release = { item: ProviderItem; tracks: number };
const maxTracks = 500;
// Play all pages through the list and reads its albums within one deadline, as long as one list request may take.
const loadTime = 30_000;
// Reading a list whole, each paging request asks for this many releases (Bandcamp's own page asks for 20).
const loadCount = 100;
// Four concurrent HTTP album reads let the head albums finish in one wave without bursting Bandcamp.
const albumLanes = 4;
// Play all starts on the first page's first few albums while the rest is read in the background.
const headAlbums = 4;
// Releases read past those that fill the list by Bandcamp's counts, so an album that fails to read is replaced.
const spareReleases = 4;
/** The rest of a fan's list, after its first albums, and whether it ends under 500 tracks while the fan has more. */
export type FanListRest = { items: ProviderItem[]; short: boolean };

/** The releases up to the first few albums: they play while the rest is read. */
function headOf(releases: Release[]) {
  let albums = 0;
  const end = releases.findIndex(
    (release) => release.item.kind === "collection" && ++albums > headAlbums,
  );
  return end === -1 ? releases : releases.slice(0, end);
}

/** How many releases fill the list by Bandcamp's track counts, with the spares; all of them when they don't. */
function wanted(listed: Release[]) {
  let tracks = 0;
  let index = 0;
  while (index < listed.length && tracks < maxTracks) tracks += listed[index++]!.tracks;
  return tracks < maxTracks ? Infinity : index + spareReleases;
}

/** Runs tasks so that at most `count` are underway at once, the rest in the order they came, `first` ones first. */
function lanes(count: number) {
  let running = 0;
  const waiting: (() => void)[] = [];
  return async <T>(task: () => Promise<T>, first = false): Promise<T> => {
    if (running < count) running++;
    else
      await new Promise<void>((resolve) => {
        if (first) waiting.unshift(resolve);
        else waiting.push(resolve);
      });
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
  const expected = entry.kind === "album" ? "album" : entry.kind === "track" ? "track" : undefined;
  if (!title || !expected || source.kind !== expected) return null;
  const band = label(entry.creator?.name) ?? label(entry.subtitle);
  const image = bcbitsImage(entry.images?.[0]?.url);
  const streamed = entry.type === "collection" ? entry.count : undefined;
  return {
    item: {
      id: providerItemId("bandcamp", source.url),
      provider: "bandcamp",
      kind: source.kind === "album" ? "collection" : "media",
      title,
      url: source.url,
      ...(band ? { subtitle: band, creator: { title: band, url: `https://${source.host}/` } } : {}),
      ...(image ? { thumbnail: image } : {}),
    },
    tracks:
      source.kind === "album" && typeof streamed === "number" && Number.isSafeInteger(streamed)
        ? Math.max(1, streamed)
        : 1,
  };
}

const releases = (entries: readonly SourceItem[]) =>
  entries.map(fanRelease).filter((release): release is Release => release !== null);

export function createBandcampFans(request?: typeof fetch) {
  const lane = lanes(albumLanes);

  async function firstPage(fan: Fan, limit: number, signal?: AbortSignal) {
    const pageFetch = reusePageFetch(fan.url, request);
    const { info, page } = await runBandcamp(
      Effect.gen(function* () {
        const info = yield* Bandcamp.get(fan.url);
        const page = yield* Bandcamp.list(fan.url, { limit });
        return { info, page };
      }),
      signal,
      pageFetch,
    ).catch((error) => {
      signal?.throwIfAborted();
      if (error instanceof ProviderError) throw unavailable();
      throw error;
    });
    return {
      title: label(info.title) ?? `${fan.fan}'s ${fan.list}`,
      releases: releases(page.items),
      ...(page.nextCursor ? { nextCursor: page.nextCursor } : {}),
    };
  }

  async function nextPage(fan: Fan, cursor: string, count: number, signal?: AbortSignal) {
    const page = await runBandcamp(
      Bandcamp.list(fan.url, { cursor, limit: count }),
      signal,
      request,
    ).catch((error) => {
      signal?.throwIfAborted();
      if (error instanceof ProviderError) {
        if (error.status === 400)
          throw new ProviderError("Invalid Bandcamp page. Open the link again.", 400);
        throw unavailable();
      }
      throw error;
    });
    return {
      releases: releases(page.items),
      ...(page.nextCursor ? { nextCursor: page.nextCursor } : {}),
    };
  }

  async function browse(url: string, cursor?: string, signal?: AbortSignal): Promise<ProviderPage> {
    const fan = bandcampFanUrl(url);
    if (!fan) throw new ProviderError("Enter a Bandcamp fan's collection or wishlist link.", 400);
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
    first: boolean,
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
        () => runBandcamp(Bandcamp.get(source.url), deadline, request),
        first,
      );
      if (info.type !== "collection") return;
      const image = album.thumbnail ?? bcbitsImage(info.images?.[0]?.url);
      const albumArtist = album.subtitle ?? label(info.creator?.name) ?? label(info.subtitle);
      const seen = new Set<string>();
      const tracks: ProviderItem[] = [];
      for (const entry of info.items ?? []) {
        if (entry.type !== "media" || entry.streamable === false) continue;
        let track: Target;
        try {
          track = target(entry.url);
        } catch {
          continue;
        }
        const title = label(entry.title);
        if (!title || track.kind !== "track" || track.host !== source.host || seen.has(track.url))
          continue;
        seen.add(track.url);
        const artist = label(entry.creator?.name) ?? albumArtist;
        tracks.push({
          id: providerItemId("bandcamp", track.url),
          provider: "bandcamp",
          kind: "media",
          title,
          url: track.url,
          ...(artist
            ? { creator: { title: artist, url: `https://${source.host}/` }, subtitle: artist }
            : {}),
          ...(image ? { thumbnail: image } : {}),
          ...(typeof entry.durationSec === "number" &&
          Number.isFinite(entry.durationSec) &&
          entry.durationSec >= 0 &&
          entry.durationSec <= Number.MAX_SAFE_INTEGER
            ? { duration: entry.durationSec }
            : {}),
          collection: { title: album.title, url: source.url, index: tracks.length },
        });
        if (tracks.length >= maxTracks) break;
      }
      if (!tracks.length) return;
      return [album.url, tracks];
    } catch (error) {
      caller?.throwIfAborted();
      if (deadline.aborted || error instanceof ProviderError) return;
      throw error;
    }
  }

  /** Each release's tracks: a track as it is, an album's as read, none for one that wasn't. */
  const expand = (chosen: Release[], tracks: Map<string, ProviderItem[]>) =>
    chosen.flatMap(({ item }) => (item.kind === "media" ? [item] : (tracks.get(item.url) ?? [])));
  const albumsOf = (chosen: Release[]) =>
    chosen.flatMap(({ item }) => (item.kind === "collection" ? [item] : []));

  async function read(
    albums: ProviderItem[],
    deadline: AbortSignal,
    caller: AbortSignal | undefined,
    first = false,
  ) {
    const entries = await Promise.all(
      albums.map((album) => readAlbum(album, deadline, caller, first)),
    );
    return new Map(
      entries.filter((entry): entry is readonly [string, ProviderItem[]] => entry !== undefined),
    );
  }

  /**
   * Play all: the tracks of the fan's list, newest first, each album's in order, up to 500. The first page's first
   * albums come at once, so the list starts playing in seconds; `more` pages through the list and reads the albums
   * that fill it, and says whether the list is `short` (under 500 tracks while the fan has more). Whatever is read
   * when the deadline passes is what plays.
   */
  async function start(
    url: string,
    signal?: AbortSignal,
  ): Promise<ProviderPage & { more?: Promise<FanListRest> }> {
    const fan = bandcampFanUrl(url);
    if (!fan) throw new ProviderError("Enter a Bandcamp fan's collection or wishlist link.", 400);
    const deadline = AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(loadTime)]);
    const first = await firstPage(fan, loadCount, deadline);
    const head = headOf(first.releases);
    const headRead = read(albumsOf(head), deadline, signal, true);
    const rest = (async () => {
      const listed = [...first.releases];
      let cursor = first.nextCursor;
      while (cursor && listed.length < wanted(listed)) {
        let page;
        try {
          page = await lane(() => nextPage(fan, cursor!, loadCount, deadline));
        } catch (error) {
          // A later page that fails or comes too late ends the list where it is.
          signal?.throwIfAborted();
          if (deadline.aborted || error instanceof ProviderError) break;
          throw error;
        }
        if (!page.releases.length) break;
        listed.push(...page.releases);
        cursor = page.nextCursor;
      }
      const chosen = listed.slice(head.length, wanted(listed));
      const tracks = await read(albumsOf(chosen), deadline, signal);
      signal?.throwIfAborted();
      return { chosen, tracks, unread: !!cursor || head.length + chosen.length < listed.length };
    })();
    rest.catch(() => {}); // Awaited through `more`, unless reading the first albums fails first.
    const headTracks = await headRead;
    signal?.throwIfAborted();
    const items = expand(head, headTracks).slice(0, maxTracks);
    const more = rest.then(({ chosen, tracks, unread }) => {
      const later = expand(chosen, tracks).slice(0, maxTracks - items.length);
      const missed = [...albumsOf(head), ...albumsOf(chosen)].some(
        (album) => !headTracks.has(album.url) && !tracks.has(album.url),
      );
      return { items: later, short: items.length + later.length < maxTracks && (unread || missed) };
    });
    if (items.length) return { title: first.title, items, more };
    const { items: later } = await more;
    if (!later.length) throw new ProviderError("This Bandcamp fan page has no public tracks.");
    return { title: first.title, items: later };
  }

  /** The whole list at once, for Queue all and saved lists. */
  async function load(url: string, signal?: AbortSignal): Promise<ProviderPage> {
    const { more, ...page } = await start(url, signal);
    return more ? { ...page, items: [...page.items, ...(await more).items] } : page;
  }

  return { browse, start, load };
}

const fans = createBandcampFans();
export const browseBandcampFan = fans.browse;
export const startBandcampFan = fans.start;
export const loadBandcampFan = fans.load;
