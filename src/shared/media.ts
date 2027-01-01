import type { MediaImage } from "@avoid.quest/sources";

export type CoverSizes = readonly MediaImage[];

export const audioExtensions = new Set(
  "mp3 flac m4a aac ogg opus wav aiff aif wma alac ape ac3 dts dsf dff".split(
    " "
  )
);

const mediaFileExtensions = new Set([
  ..."mp4 m4v mov webm mkv avi wmv flv mpg mpeg ts m2ts 3gp ogv m3u8 oga mka".split(
    " "
  ),
  ...audioExtensions,
]);
export function isMediaFileUrl(url: string) {
  try {
    const name =
      decodeURIComponent(new URL(url).pathname).split("/").at(-1) ?? "";
    return (
      name.includes(".") &&
      mediaFileExtensions.has(name.split(".").at(-1)?.toLowerCase() ?? "")
    );
  } catch {
    return false;
  }
}

export type MediaShape = "atom" | "playlist";

export type CollectionLink = { title: string; url: string };
export type MediaCollection = CollectionLink & {
  index?: number;
  parent?: CollectionLink;
};

export const episodeTitle =
  /^S(?<season>\d{1,3})E(?<episode>\d{1,4})(?: · (?<title>.+))?$/u;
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
