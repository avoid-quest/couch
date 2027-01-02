import type { SourceItem } from "@avoid.quest/sources";
import { Bandcamp } from "@avoid.quest/sources/bandcamp";
import { Effect } from "effect";

import {
  listsPageUrl,
  type BrowseRequest,
  type ProviderItem,
  type ProviderPage,
} from "../../shared/providers";
import { runtime } from "../runtime";
import {
  label,
  ProviderError,
  providerItemId,
  withDeadline,
  withProviderItem,
} from "./http";
import { browseLists, cover, providerFailure } from "./source";

export type Target = { url: string; kind: "track" | "album"; host: string };

const maxTracks = 500;
const maxSearchResults = 50;
const albumTime = 30_000;
export const invalidCatalogMessage =
  "Bandcamp sent something Couch can't read. Try again.";
const invalidCatalog = () => new ProviderError(invalidCatalogMessage);
const noStream = () =>
  new ProviderError(
    "This track plays only with a Bandcamp account, so Couch can't play it."
  );
const validDuration = (value: number | undefined) =>
  typeof value === "number" &&
  Number.isFinite(value) &&
  value >= 0 &&
  value <= Number.MAX_SAFE_INTEGER
    ? value
    : undefined;

const invalid = () =>
  new ProviderError(
    "Enter a public Bandcamp track or album link, such as https://artist.bandcamp.com/album/title.",
    400
  );

export function target(value: unknown): Target {
  if (
    typeof value !== "string" ||
    value.length > 2_048 ||
    /[\u0000-\u0020\u007f\\]/u.test(value)
  )
    throw invalid();
  const { host, page, slug } =
    // oxlint-disable-next-line require-unicode-regexp -- with it, ſ and the Kelvin sign count as s and k, and links with them would pass
    /^https?:\/\/(?<host>[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.bandcamp\.com)\/(?<page>track|album)\/(?<slug>[a-z0-9_-]+)\/?(?:[?#].*)?$/i.exec(
      value
    )?.groups ?? {};
  if (!host || /^(?:www|daily|api|m)\./iu.test(host)) throw invalid();
  const kind = page?.toLowerCase() === "album" ? "album" : "track";
  return {
    url: `https://${host.toLowerCase()}/${kind}/${slug}`,
    host: host.toLowerCase(),
    kind,
  };
}

function sameTarget(value: string, expected: Target): boolean {
  try {
    return target(value).url === expected.url;
  } catch {
    return false;
  }
}
function bcbitsImage(value: unknown): string | undefined {
  if (
    typeof value !== "string" ||
    value.length > 2_048 ||
    /[\u0000-\u0020\u007f\\]/u.test(value)
  )
    return;
  const { host, path } =
    // oxlint-disable-next-line require-unicode-regexp -- with it, ſ and the Kelvin sign count as s and k, and links with them would pass
    /^(?:https?:)?\/\/(?<host>f\d+\.bcbits\.com)(?<path>\/img\/[a-z0-9_-]+\.(?:jpe?g|png|webp|gif))(?:[?#].*)?$/i.exec(
      value
    )?.groups ?? {};
  if (host) return `https://${host.toLowerCase()}${path}`;
}

export function bandcampCover(
  item: Pick<SourceItem, "images">
): Pick<ProviderItem, "thumbnail" | "images"> {
  const thumbnail = bcbitsImage(item.images?.[0]?.url);
  return thumbnail ? { ...cover(item), thumbnail } : {};
}

export function mapAlbumTracks(
  source: Target,
  entries: readonly SourceItem[] | undefined,
  albumTitle: string,
  image: Pick<ProviderItem, "thumbnail" | "images">,
  albumArtist: string | undefined
): ProviderItem[] {
  const seen = new Set<string>();
  const items: ProviderItem[] = [];
  for (const entry of entries ?? []) {
    if (entry.type !== "media" || entry.streamable === false) continue;
    let page: Target;
    try {
      page = target(entry.url);
    } catch {
      continue;
    }
    const trackTitle = label(entry.title);
    if (
      !trackTitle ||
      page.kind !== "track" ||
      page.host !== source.host ||
      seen.has(page.url)
    )
      continue;
    seen.add(page.url);
    const trackArtist = label(entry.creator?.name) ?? albumArtist;
    const duration = validDuration(entry.durationSec);
    items.push({
      id: providerItemId("bandcamp", page.url),
      provider: "bandcamp",
      kind: "media",
      title: trackTitle,
      url: page.url,
      ...(trackArtist
        ? {
            creator: { title: trackArtist, url: `https://${source.host}/` },
            subtitle: trackArtist,
          }
        : {}),
      ...image,
      ...(duration !== undefined ? { duration } : {}),
      collection: { title: albumTitle, url: source.url, index: items.length },
    });
    if (items.length >= maxTracks) break;
  }
  return items;
}

async function search(
  query: string,
  signal?: AbortSignal
): Promise<ProviderPage> {
  if (query.length > 200)
    throw new ProviderError(
      "Enter a Bandcamp search of at most 200 characters.",
      400
    );
  const unavailable = new ProviderError(
    "Bandcamp's search didn't answer. Try again shortly."
  );
  const read = Bandcamp.search(query).pipe(Effect.mapError(() => unavailable));
  const results = await runtime
    .runPromise(read, { signal })
    .catch(providerFailure(signal));
  const seen = new Set<string>();
  const items: ProviderItem[] = [];
  for (const entry of results.items) {
    if (entry.kind !== "album" && entry.kind !== "track") continue;
    let source: Target;
    try {
      source = target(entry.url);
    } catch {
      continue;
    }
    const title = label(entry.title);
    if (!title || seen.has(source.url) || source.kind !== entry.kind) continue;
    seen.add(source.url);
    const artist =
      label(entry.creator?.name) ??
      (entry.kind === "album" ? label(entry.subtitle) : undefined);
    const image = bandcampCover(entry);
    items.push({
      id: providerItemId("bandcamp", source.url),
      provider: "bandcamp",
      kind: source.kind === "album" ? "collection" : "media",
      title,
      url: source.url,
      ...(artist
        ? {
            subtitle: artist,
            creator: { title: artist, url: `https://${source.host}/` },
          }
        : {}),
      ...image,
    });
    if (items.length >= maxSearchResults) break;
  }
  return { title: "Bandcamp", items };
}

export async function loadBandcampAlbum(
  url: string,
  signal?: AbortSignal
): Promise<ProviderPage> {
  signal?.throwIfAborted();
  const cancellation = withDeadline(signal, albumTime);
  const source = target(url);
  if (source.kind !== "album")
    throw new ProviderError(
      "Choose a Bandcamp album link to queue its tracks.",
      400
    );
  const read = Bandcamp.get(source.url);
  const info = await runtime
    .runPromise(read, { signal: cancellation })
    .catch(providerFailure(cancellation, invalidCatalogMessage));
  if (
    info.type !== "collection" ||
    info.kind !== "album" ||
    (info.count !== undefined && info.count !== info.items?.length) ||
    !sameTarget(info.url, source)
  )
    throw invalidCatalog();
  const title = label(info.title);
  if (!title) throw invalidCatalog();
  const image = bandcampCover(info);
  const subtitle = label(info.creator?.name) ?? label(info.subtitle);
  const description = label(info.description, 2000);
  const items = mapAlbumTracks(source, info.items, title, image, subtitle);
  if (!items.length)
    throw new ProviderError("This Bandcamp album has no public tracks.");
  const count = items.length;
  return withProviderItem("bandcamp", source.url, "collection", {
    title,
    count,
    ...image,
    subtitle,
    description,
    items,
  });
}

async function track(
  source: Target,
  signal?: AbortSignal
): Promise<ProviderPage> {
  const read = Bandcamp.getMedia(source.url).pipe(
    Effect.catchTags({ PlaybackUnavailable: () => Effect.succeed(null) })
  );
  const delivery = await runtime
    .runPromise(read, { signal })
    .catch(providerFailure(signal, invalidCatalogMessage));
  if (!delivery) throw noStream();
  const resolved = delivery.item;
  if (!resolved || !sameTarget(resolved.url, source)) throw invalidCatalog();
  const title = label(resolved.title);
  if (!title) throw invalidCatalog();
  const image = bandcampCover(resolved);
  const artist = label(resolved.creator?.name);
  const description = label(resolved.description, 1_000);
  const duration = validDuration(resolved.durationSec);
  const item: ProviderItem = {
    id: providerItemId("bandcamp", source.url),
    provider: "bandcamp",
    kind: "media",
    title,
    url: source.url,
    ...(artist
      ? {
          creator: { title: artist, url: `https://${source.host}/` },
          subtitle: artist,
        }
      : {}),
    ...image,
    ...(description ? { description } : {}),
    ...(duration !== undefined ? { duration } : {}),
  };
  return { title: item.title, item, items: [item] };
}

export async function browseBandcamp(
  request: BrowseRequest,
  signal?: AbortSignal
): Promise<ProviderPage> {
  signal?.throwIfAborted();
  const artist = request.url && listsPageUrl(request.url);
  if (artist)
    return browseLists("bandcamp", Bandcamp, artist, request.cursor, signal);
  if (request.cursor !== undefined)
    throw new ProviderError(
      "Start a new Bandcamp search or open an album link.",
      400
    );
  if (
    request.query !== undefined &&
    (typeof request.query !== "string" ||
      request.query.length > 2_048 ||
      /[\u0000-\u001f\u007f]/u.test(request.query))
  )
    throw new ProviderError(
      "Enter a public Bandcamp track or album link.",
      400
    );
  if (request.url !== undefined && typeof request.url !== "string")
    throw new ProviderError(
      "Enter a public Bandcamp track or album link.",
      400
    );
  const value = request.url || request.query?.trim();
  if (!value) return { title: "Bandcamp", items: [] };
  if (!request.url && !/^https?:\/\//iu.test(value))
    return search(value, signal);
  const source = target(value);
  if (source.kind === "album") return loadBandcampAlbum(source.url, signal);
  return track(source, signal);
}
