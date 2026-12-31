import type { CSSProperties, HTMLAttributes, MouseEventHandler } from "react";
import type { ArtShape } from "@/art-shape";
import { MediaArtwork, useArtRatio } from "@/components/MediaArtwork";
import { coverAt } from "@/cover";
import { detailHref, plainClick } from "@/detail-navigation";
import { lights } from "@/light";
import { isTvPresentation } from "@/session/presentation";
import type { CoverSizes } from "../../shared/media";
import { ArtLevel, useLevel } from "./Level";
import { useRelatedMenu, type Related } from "./MediaContext";
import { ItemMenu, useItemMenu, type MenuAction } from "./RowMenu";
import { shapeRatio } from "@/art-shape";

/**
 * Tile: a picture with its name and one line, an item of a Shelf's or a Wall's list. Its place says how high the picture
 * stands (`--tile-h`, index.css), the picture's own shape how wide. It is one focus stop whose press does its main verb;
 * its other verbs, and where it leads (`related`), wait in its menu: its "…", right-click, a long press or a held OK.
 */
export function MediaTile({
  title,
  meta,
  related,
  thumbnail,
  images,
  shape,
  logo = false,
  progress,
  dim = false,
  source,
  href,
  onClick,
  disabled,
  menu = [],
  ...press
}: {
  title: string;
  meta?: string;
  /** Where it leads (its source, creator, series, station), as "Go to …" verbs at the end of its menu. */
  related?: Related;
  thumbnail?: string;
  images?: CoverSizes;
  /** Its kind's shape, until the picture's own is known. */
  shape: ArtShape;
  /** A mark keeps its margins, on a ground that shows dark and light ink. */
  logo?: boolean;
  /** How far one got, 0 to 1. */
  progress?: number;
  /** Not available now (an offline channel): the picture dims. */
  dim?: boolean;
  /** Its addresses (a page's URL; a station's `radio:{id}` and stream URL): while it is what plays, its picture says so. */
  source?: string | readonly (string | undefined)[];
  href?: string;
  onClick?: MouseEventHandler<HTMLElement>;
  menu?: MenuAction[];
  disabled?: boolean;
} & Omit<HTMLAttributes<HTMLElement>, "title" | "children" | "onClick" | "className">) {
  const options = useItemMenu([...menu, ...useRelatedMenu(related)]);
  const level = useLevel(source);
  const [art, ratio] = useArtRatio(logo ? undefined : thumbnail, shapeRatio[shape], images);
  const body = (
    <>
      <span data-tile-art data-logo={logo || undefined} data-dim={dim || undefined}>
        <MediaArtwork thumbnail={thumbnail} images={images} title={title} />
        {progress != null && (
          <span
            aria-hidden="true"
            data-tile-progress
            style={{ "--done": Math.min(1, Math.max(0, progress)) } as CSSProperties}
          />
        )}
        <ArtLevel level={level} />
      </span>
      <span title={title} className="mt-2.5 block truncate text-body">
        {title}
      </span>
      {/* Its line keeps its place, so that a row of tiles stands level. */}
      <span title={meta} className="block min-h-[1lh] truncate text-meta text-muted-foreground">
        {meta}
      </span>
    </>
  );
  const target = {
    "data-media-tile": "",
    className:
      "block w-full min-w-0 cursor-pointer text-left disabled:cursor-default disabled:opacity-50",
    ...options.target,
    ...press,
  };
  return (
    <li
      ref={art}
      data-tile
      {...options.item}
      {...lights(coverAt(thumbnail, images, 16))}
      style={{ "--tile-ratio": ratio } as CSSProperties}
    >
      {href && !disabled ? (
        <a {...target} href={detailHref(href)} onClick={onClick && plainClick(onClick)}>
          {body}
        </a>
      ) : (
        <button type="button" {...target} disabled={disabled} onClick={onClick}>
          {body}
        </button>
      )}
      {/* On the TV it is no focus stop, so Up and Down go shelf to shelf and a held OK opens it, unless nothing can play:
        then it is the tile's one stop. A finger's long press opens it, and a screen reader finds it. */}
      <ItemMenu
        data-tile-menu
        menu={options}
        title={title}
        tabIndex={isTvPresentation() && !disabled ? -1 : undefined}
      />
    </li>
  );
}
