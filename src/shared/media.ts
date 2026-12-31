import type { MediaImage } from "@avoid.quest/sources";

/** An item's cover in every size its source has, the widest first (kit's `images`), when it has more than one. */
export type CoverSizes = readonly MediaImage[];

export const audioExtensions = new Set(
  "mp3 flac m4a aac ogg opus wav aiff aif wma alac ape ac3 dts dsf dff".split(" "),
);

// A file of media by its extension: a picture's, a stream's, or a sound's. Not a DASH manifest (.mpd): no Device plays
// DASH (web-media.ts).
const mediaFileExtensions = new Set([
  ..."mp4 m4v mov webm mkv avi wmv flv mpg mpeg ts m2ts 3gp ogv m3u8 oga mka".split(" "),
  ...audioExtensions,
]);
/** Whether a URL names a file of media by its extension, which a pasted link then plays as itself, not as a page. */
export function isMediaFileUrl(url: string) {
  try {
    const name = decodeURIComponent(new URL(url).pathname).split("/").at(-1) ?? "";
    return name.includes(".") && mediaFileExtensions.has(name.split(".").at(-1)!.toLowerCase());
  } catch {
    return false;
  }
}

// A catalog reference is either playable by itself or expands into ordered
// playable atoms when it is queued.
export type MediaShape = "atom" | "playlist";

export type CollectionLink = { title: string; url: string };
export type MediaCollection = CollectionLink & { index?: number; parent?: CollectionLink };

// StreamingCommunity names an episode "S01E01 · Episodio 1" (src/server/streamingcommunity.ts).
export const episodeTitle = /^S(\d{1,3})E(\d{1,4})(?: · (.+))?$/;
/** The name of an episode's series, which its own title leaves out; nothing for anything else. */
export const episodeSeries = ({
  title,
  subtitle,
  collection,
}: {
  title: string;
  subtitle?: string;
  collection?: MediaCollection;
}) =>
  episodeTitle.test(title)
    ? (collection?.parent?.title ?? subtitle ?? collection?.title)
    : undefined;
