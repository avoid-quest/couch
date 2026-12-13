import type { SourceItem } from "@avoid.quest/sources";
import { Bandcamp } from "@avoid.quest/sources/bandcamp";
import { Effect } from "effect";
import type { BrowseRequest, ProviderItem, ProviderPage } from "../../shared/providers";
import { label, ProviderError, providerItemId, withProviderItem } from "./http";
import { runSource } from "./source";

export type Target = { url: string; kind: "track" | "album"; host: string };

const maxTracks = 500;
const maxSearchResults = 50;
const albumTime = 30_000;
const invalidCatalogMessage = "Bandcamp returned invalid catalog information.";
const invalidCatalog = () => new ProviderError(invalidCatalogMessage);
const noStream = () =>
  new ProviderError(
    "This Bandcamp track has no supported public audio stream. Account-only playback is not supported.",
  );
const validDuration = (value: number | undefined) =>
  typeof value === "number" &&
  Number.isFinite(value) &&
  value >= 0 &&
  value <= Number.MAX_SAFE_INTEGER
    ? value
    : undefined;

export function target(value: unknown): Target {
  const invalid = () =>
    new ProviderError(
      "Enter a public Bandcamp track or album link, such as https://artist.bandcamp.com/album/title.",
      400,
    );
  if (typeof value !== "string" || value.length > 2_048 || /[\u0000-\u0020\u007f\\]/.test(value))
    throw invalid();
  // Match the original authority as well: URL.port removes explicitly supplied default ports.
  const match =
    /^https?:\/\/([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.bandcamp\.com)\/(track|album)\/([a-z0-9_-]+)\/?(?:[?#].*)?$/i.exec(
      value,
    );
  if (!match || /^(?:www|daily|api|m)\./i.test(match[1]!)) throw invalid();
  return {
    url: `https://${match[1]!.toLowerCase()}/${match[2]!.toLowerCase()}/${match[3]}`,
    host: match[1]!.toLowerCase(),
    kind: match[2]!.toLowerCase() as Target["kind"],
  };
}

function sameTarget(value: string, expected: Target): boolean {
  try {
    return target(value).url === expected.url;
  } catch {
    return false;
  }
}
export function bcbitsImage(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length > 2_048 || /[\u0000-\u0020\u007f\\]/.test(value))
    return;
  const match =
    /^(?:https?:)?\/\/(f\d+\.bcbits\.com)(\/img\/[a-z0-9_-]+\.(?:jpe?g|png|webp|gif))(?:[?#].*)?$/i.exec(
      value,
    );
  if (match) return `https://${match[1]!.toLowerCase()}${match[2]}`;
}

export function runBandcamp<A>(
  operation: Parameters<typeof runSource<A>>[0],
  signal?: AbortSignal,
  request?: typeof fetch,
) {
  return runSource(operation, signal, request, invalidCatalogMessage);
}

export function mapAlbumTracks(
  source: Target,
  entries: readonly SourceItem[] | undefined,
  albumTitle: string,
  image: string | undefined,
  albumArtist: string | undefined,
): ProviderItem[] {
  const seen = new Set<string>();
  const items: ProviderItem[] = [];
  for (const entry of entries ?? []) {
    if (entry.type !== "media" || entry.streamable === false) continue;
    let track: Target;
    try {
      track = target(entry.url);
    } catch {
      continue;
    }
    const trackTitle = label(entry.title);
    if (!trackTitle || track.kind !== "track" || track.host !== source.host || seen.has(track.url))
      continue;
    seen.add(track.url);
    const trackArtist = label(entry.creator?.name) ?? albumArtist;
    const duration = validDuration(entry.durationSec);
    items.push({
      id: providerItemId("bandcamp", track.url),
      provider: "bandcamp",
      kind: "media",
      title: trackTitle,
      url: track.url,
      ...(trackArtist
        ? { creator: { title: trackArtist, url: `https://${source.host}/` }, subtitle: trackArtist }
        : {}),
      ...(image ? { thumbnail: image } : {}),
      ...(duration !== undefined ? { duration } : {}),
      collection: { title: albumTitle, url: source.url, index: items.length },
    });
    if (items.length >= maxTracks) break;
  }
  return items;
}

export function createBandcampCatalog(request?: typeof fetch) {
  async function search(query: string, signal?: AbortSignal): Promise<ProviderPage> {
    if (query.length > 200)
      throw new ProviderError("Enter a Bandcamp search of at most 200 characters.", 400);
    const unavailable = new ProviderError("Bandcamp search is unavailable. Try again shortly.");
    const results = await runBandcamp(Bandcamp.search(query), signal, request).catch((error) => {
      signal?.throwIfAborted();
      if (error instanceof ProviderError) throw unavailable;
      throw error;
    });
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
        label(entry.creator?.name) ?? (entry.kind === "album" ? label(entry.subtitle) : undefined);
      const image = bcbitsImage(entry.images?.[0]?.url);
      items.push({
        id: providerItemId("bandcamp", source.url),
        provider: "bandcamp",
        kind: source.kind === "album" ? "collection" : "media",
        title,
        url: source.url,
        ...(artist
          ? { subtitle: artist, creator: { title: artist, url: `https://${source.host}/` } }
          : {}),
        ...(image ? { thumbnail: image } : {}),
      });
      if (items.length >= maxSearchResults) break;
    }
    return { title: "Bandcamp", items };
  }

  async function album(url: string, signal?: AbortSignal): Promise<ProviderPage> {
    signal?.throwIfAborted();
    const cancellation = AbortSignal.any([
      ...(signal ? [signal] : []),
      AbortSignal.timeout(albumTime),
    ]);
    const source = target(url);
    if (source.kind !== "album")
      throw new ProviderError("Choose a Bandcamp album link to queue its tracks.", 400);
    const info = await runBandcamp(Bandcamp.get(source.url), cancellation, request);
    if (
      info.type !== "collection" ||
      info.kind !== "album" ||
      (info.count !== undefined && info.count !== info.items?.length) ||
      !sameTarget(info.url, source)
    )
      throw invalidCatalog();
    const title = label(info.title);
    if (!title) throw invalidCatalog();
    const image = bcbitsImage(info.images?.[0]?.url);
    const subtitle = label(info.creator?.name) ?? label(info.subtitle);
    const description = label(info.description, 2000);
    const items = mapAlbumTracks(source, info.items, title, image, subtitle);
    if (!items.length) throw new ProviderError("This Bandcamp album has no public tracks.");
    const count = items.length;
    return withProviderItem("bandcamp", source.url, "collection", {
      title,
      count,
      thumbnail: image,
      subtitle,
      description,
      items,
    });
  }

  async function track(source: Target, signal?: AbortSignal): Promise<ProviderPage> {
    const delivery = await runBandcamp(
      Bandcamp.getMedia(source.url).pipe(
        Effect.catchTags({ PlaybackUnavailable: () => Effect.succeed(null) }),
      ),
      signal,
      request,
    );
    if (!delivery) throw noStream();
    const resolved = delivery.item;
    if (!resolved || !sameTarget(resolved.url, source)) throw invalidCatalog();
    const title = label(resolved.title);
    if (!title) throw invalidCatalog();
    const image = bcbitsImage(resolved.images?.[0]?.url);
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
        ? { creator: { title: artist, url: `https://${source.host}/` }, subtitle: artist }
        : {}),
      ...(image ? { thumbnail: image } : {}),
      ...(description ? { description } : {}),
      ...(duration !== undefined ? { duration } : {}),
    };
    return { title: item.title, item, items: [item] };
  }

  async function browse(request: BrowseRequest, signal?: AbortSignal): Promise<ProviderPage> {
    signal?.throwIfAborted();
    if (request.cursor !== undefined)
      throw new ProviderError("Start a new Bandcamp search or open an album link.", 400);
    if (
      request.query !== undefined &&
      (typeof request.query !== "string" ||
        request.query.length > 2_048 ||
        /[\u0000-\u001f\u007f]/.test(request.query))
    )
      throw new ProviderError("Enter a public Bandcamp track or album link.", 400);
    if (request.url !== undefined && typeof request.url !== "string")
      throw new ProviderError("Enter a public Bandcamp track or album link.", 400);
    const value = request.url || request.query?.trim();
    if (!value) return { title: "Bandcamp", items: [] };
    if (!request.url && !/^https?:\/\//i.test(value)) return search(value, signal);
    const source = target(value);
    if (source.kind === "album") return album(source.url, signal);
    return track(source, signal);
  }

  return { browse, album };
}

const catalog = createBandcampCatalog();
export const browseBandcamp = catalog.browse;
export const loadBandcampAlbum = catalog.album;
