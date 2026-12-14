import { Spotify } from "@avoid.quest/sources/spotify";
import { runtime } from "../runtime";
import { providerFailure, sourceItem } from "./source";
import {
  spotifyLink,
  type BrowseRequest,
  type ProviderItem,
  type ProviderPage,
} from "../../shared/providers";
import { searchWords } from "@avoid.quest/sources";
import { label, ProviderError, withProviderItem } from "./http";
import { browseYouTube } from "./youtube";

const changed = () =>
  new ProviderError("Spotify changed its player page. Couch can't read this link yet.");
const unavailable = () => new ProviderError("Spotify search is unavailable.");
// Spotify plays only in its own DRM player; each track plays from its closest YouTube upload.
const from = "plays from YouTube";
// A match is the same recording when its length is within this of Spotify's (live and radio edits differ by more).
const matchSeconds = 10;
// Words that name another version of a song in an upload's title.
const versionWords = [
  "cover",
  "karaoke",
  "instrumental",
  "live",
  "remix",
  "nightcore",
  "sped",
  "slowed",
  "reverb",
  "8d",
  "acoustic",
  "reaction",
  "tutorial",
  "lesson",
];

// The words an upload's title must carry: Spotify's title without its "(feat. …)", "[…]" or " - Remastered …" parts.
function titleWords(title: string): string[] {
  const core = title
    .split(" - ")[0]!
    .replace(/\([^)]*\)|\[[^\]]*\]/g, " ")
    .replace(/\s(?:feat|ft)\.?\s.*$/i, "");
  const words = searchWords(core);
  return words.length ? words : searchWords(title);
}

// A re-released song or album is another ID with the same title, byline and length: it reads as the same row, so it
// shows once. Playlists and artists of one name are different ones.
const released = (item: ProviderItem) =>
  /^https:\/\/open\.spotify\.com\/(track|album)\//.exec(item.url)?.[1];
const sameRow = (a: ProviderItem, b: ProviderItem) =>
  a.url === b.url ||
  (!!released(a) &&
    released(a) === released(b) &&
    a.title === b.title &&
    a.subtitle === b.subtitle &&
    Math.abs((a.duration ?? 0) - (b.duration ?? 0)) <= 5);

export function createSpotifyCatalog(searchYouTube: typeof browseYouTube = browseYouTube) {
  async function spotifyTrack(url: string, signal?: AbortSignal) {
    const read = Spotify.Spotify.use((spotify) => spotify.get(url));
    const value = await runtime.runPromise(read, { signal }).catch(providerFailure(signal));
    if (value.kind !== "track") throw changed();
    const item = sourceItem("spotify", value);
    const artists = label(value.creator?.name);
    item.subtitle = artists ? `${artists}, ${from}` : from;
    return { item, artists, names: value.artists };
  }

  /** What open.spotify.com's search shows a logged-out visitor, in its order: the top result, songs, artists, albums, playlists. */
  async function search(query: string, signal?: AbortSignal): Promise<ProviderPage> {
    try {
      const read = Spotify.Spotify.use((spotify) => spotify.search(query));
      const results = await runtime.runPromise(read, { signal }).catch(providerFailure(signal));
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
        .filter((item, index, all) => all.findIndex((other) => sameRow(other, item)) === index);
      return { title: "Spotify", items };
    } catch (error) {
      signal?.throwIfAborted();
      if (error instanceof ProviderError) throw unavailable();
      throw error;
    }
  }

  async function browse(browse: BrowseRequest, signal?: AbortSignal): Promise<ProviderPage> {
    signal?.throwIfAborted();
    if (!browse.url) {
      if (browse.cursor)
        throw new ProviderError("Paste a Spotify track, album, playlist or artist link.", 400);
      const query = browse.query?.trim();
      return query ? search(query, signal) : { title: "Spotify", items: [] };
    }
    const link = spotifyLink(browse.url);
    if (!link || browse.cursor)
      throw new ProviderError("Paste a Spotify track, album, playlist or artist link.", 400);
    if (link.kind === "track") {
      const { item } = await spotifyTrack(link.url, signal);
      return { title: item.title, item, items: [item] };
    }
    const read = Spotify.Spotify.use((spotify) => spotify.get(link.url));
    const list = await runtime.runPromise(read, { signal }).catch(providerFailure(signal));
    if (list.type !== "collection") throw changed();
    const { title, thumbnail, subtitle } = sourceItem("spotify", list);
    const items = (list.items ?? []).slice(0, 500).map((value, index) => {
      const artists = label(value.creator?.name);
      return {
        ...sourceItem("spotify", value),
        subtitle: artists ? `${artists}, ${from}` : from,
        thumbnail,
        collection: { title, url: link.url, index: value.parent?.index ?? index },
      };
    });
    if (!items.length) throw new ProviderError("This Spotify list has no playable tracks.", 404);
    return withProviderItem("spotify", link.url, "collection", {
      title,
      subtitle,
      thumbnail,
      items,
    });
  }

  /** The YouTube upload a Spotify track plays from: a search hit naming its title and an artist, closest in length within ±10 s. */
  async function match(
    url: string,
    signal?: AbortSignal,
  ): Promise<{ url: string; item: ProviderItem }> {
    const link = spotifyLink(url);
    if (link?.kind !== "track") throw new ProviderError("Choose a Spotify track.", 400);
    const { item, artists, names } = await spotifyTrack(link.url, signal);
    if (!item.duration) throw changed();
    const query = `${artists ?? ""} ${item.title}`.trim().slice(0, 200);
    const title = titleWords(item.title);
    const credits = (names ?? (artists ? [artists] : [])).map(searchWords);
    const off = (hit: ProviderItem) => Math.abs(hit.duration! - item.duration!);
    // Another version of the song (a cover, a remix, live…) only stands in when the track itself is that version; an
    // artist's name (the band Live) names no version.
    const ownWords = new Set([...searchWords(item.title), ...credits.flat()]);
    const otherVersion = (words: Set<string>) =>
      versionWords.some((word) => words.has(word) && !ownWords.has(word));
    const hit = (await searchYouTube({ query }, signal)).items
      .filter((hit) => {
        if (hit.kind !== "media" || hit.live || hit.duration === undefined) return false;
        if (off(hit) > matchSeconds) return false;
        const words = new Set(searchWords(`${hit.title} ${hit.subtitle ?? ""}`));
        const titled = new Set(searchWords(hit.title));
        return (
          !otherVersion(titled) &&
          title.every((word) => titled.has(word)) &&
          (!credits.length || credits.some((name) => name.every((word) => words.has(word))))
        );
      })
      .reduce<ProviderItem | undefined>(
        (best, hit) => (best && off(best) <= off(hit) ? best : hit),
        undefined,
      );
    if (!hit) throw new ProviderError("Couch found no YouTube upload of this Spotify track.", 404);
    return { url: hit.url, item };
  }

  return { browse, match };
}

const catalog = createSpotifyCatalog();
export const browseSpotify = catalog.browse;
export const loadSpotifyList = catalog.browse;
export const matchSpotifyTrack = catalog.match;
