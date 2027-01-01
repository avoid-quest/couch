import {
  findSong,
  type SearchableSource,
  type SourceServices,
} from "@avoid.quest/sources";
import { Spotify } from "@avoid.quest/sources/spotify";
import { YouTubeDirect } from "@avoid.quest/sources/youtube-direct";
import { Option, Stream } from "effect";

import {
  spotifyLink,
  type BrowseRequest,
  type ProviderItem,
  type ProviderPage,
} from "../../shared/providers";
import { runtime } from "../runtime";
import { label, ProviderError, withProviderItem } from "./http";
import { providerFailure, sourceItem } from "./source";

const changed = () =>
  new ProviderError(
    "Spotify changed its player page. Couch can't read this link yet."
  );
const unavailable = () =>
  new ProviderError("Spotify's search didn't answer. Try again.");
const from = "plays from YouTube";

const released = (item: ProviderItem) =>
  /^https:\/\/open\.spotify\.com\/(track|album)\//.exec(item.url)?.[1];
const sameRow = (a: ProviderItem, b: ProviderItem) =>
  a.url === b.url ||
  (!!released(a) &&
    released(a) === released(b) &&
    a.title === b.title &&
    a.subtitle === b.subtitle &&
    Math.abs((a.duration ?? 0) - (b.duration ?? 0)) <= 5);

export function createSpotifyCatalog(
  youtube: SearchableSource<SourceServices> = YouTubeDirect
) {
  async function spotifyTrack(url: string, signal?: AbortSignal) {
    const read = Spotify.get(url);
    const value = await runtime
      .runPromise(read, { signal })
      .catch(providerFailure(signal));
    if (value.kind !== "track") throw changed();
    const item = sourceItem("spotify", value);
    const artists = label(value.creator?.name);
    item.subtitle = artists ? `${artists}, ${from}` : from;
    return { item, song: value };
  }

  async function search(
    query: string,
    signal?: AbortSignal
  ): Promise<ProviderPage> {
    try {
      const read = Spotify.search(query);
      const results = await runtime
        .runPromise(read, { signal })
        .catch(providerFailure(signal));
      const items = results.items
        .map((value) => {
          const item = sourceItem("spotify", value);
          if (value.kind === "artist") {
            item.kind = "collection";
            item.subtitle = "Artist";
          } else if (value.kind === "track") {
            item.subtitle = item.subtitle ? `${item.subtitle}, ${from}` : from;
          }
          return item;
        })
        .filter(
          (item, index, all) =>
            all.findIndex((other) => sameRow(other, item)) === index
        );
      return { title: "Spotify", items };
    } catch (error) {
      signal?.throwIfAborted();
      if (error instanceof ProviderError) throw unavailable();
      throw error;
    }
  }

  async function browse(
    request: BrowseRequest,
    signal?: AbortSignal
  ): Promise<ProviderPage> {
    signal?.throwIfAborted();
    if (!request.url) {
      if (request.cursor)
        throw new ProviderError(
          "Paste a Spotify track, album, playlist or artist link.",
          400
        );
      const query = request.query?.trim();
      return query ? search(query, signal) : { title: "Spotify", items: [] };
    }
    const link = spotifyLink(request.url);
    if (!link || request.cursor)
      throw new ProviderError(
        "Paste a Spotify track, album, playlist or artist link.",
        400
      );
    if (link.kind === "track") {
      const { item } = await spotifyTrack(link.url, signal);
      return { title: item.title, item, items: [item] };
    }
    const read = Spotify.get(link.url);
    const list = await runtime
      .runPromise(read, { signal })
      .catch(providerFailure(signal));
    if (list.type !== "collection") throw changed();
    const { title, thumbnail, images, subtitle } = sourceItem("spotify", list);
    const items = (list.items ?? []).slice(0, 500).map((value, index) => {
      const artists = label(value.creator?.name);
      return {
        ...sourceItem("spotify", value),
        subtitle: artists ? `${artists}, ${from}` : from,
        thumbnail,
        images,
        collection: {
          title,
          url: link.url,
          index: value.parent?.index ?? index,
        },
      };
    });
    if (!items.length)
      throw new ProviderError("This Spotify list has no playable tracks.", 404);
    return withProviderItem("spotify", link.url, "collection", {
      title,
      subtitle,
      thumbnail,
      images,
      items,
    });
  }

  async function match(
    url: string,
    signal?: AbortSignal
  ): Promise<{ url: string; item: ProviderItem }> {
    const link = spotifyLink(url);
    if (link?.kind !== "track")
      throw new ProviderError("Choose a Spotify track.", 400);
    const { item, song } = await spotifyTrack(link.url, signal);
    if (!item.duration) throw changed();
    const found = await runtime
      .runPromise(Stream.runLast(findSong(song, [youtube])), { signal })
      .catch(providerFailure(signal));
    const upload = Option.getOrElse(found, () => []).find(
      (version) => version.durationSec
    );
    if (!upload)
      throw new ProviderError(
        "Couch found no YouTube upload of this Spotify track.",
        404
      );
    return { url: upload.url, item };
  }

  return { browse, match };
}

const catalog = createSpotifyCatalog();
export const browseSpotify = catalog.browse;
export const loadSpotifyList = catalog.browse;
export const matchSpotifyTrack = catalog.match;
