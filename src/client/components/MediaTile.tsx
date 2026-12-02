import type { ComponentProps, CSSProperties, MouseEventHandler } from "react";
import { Button } from "@/components/ui/button";
import { MediaArtwork, useArtRatio } from "@/components/MediaArtwork";
import { cn } from "@/lib/utils";
import { detailHref } from "@/detail-navigation";
import { isTvPresentation } from "@/session/presentation";
import { shapeRatio } from "./Stage";
import { artAspect, artShape, fillsFrame, type ArtShape } from "@/art-shape";
import { ItemMenu, useItemMenu, type MenuAction } from "./RowMenu";
import { Level, useLevel } from "./Level";
import { useArtwork } from "./AmbientLight";
import { useRelatedMenu, type Related } from "./MediaContext";

// A channel keeps its circle in a frame of another shape: as large as the frame's shorter side, centred.
const roundInFrame =
  "mx-auto aspect-square! h-auto! w-[min(100%,var(--tile-art))]! rounded-full object-cover";
/** A media item's shape (art-shape.ts): an episode is a frame, the rest go by their source. */
export const tileShape = (source: string | undefined, episode: boolean) =>
  artShape(source, episode ? "episode" : "media");
// A shelf is a strip: every picture at one height (--strip, index.css), as wide as its own shape makes it. Posters stand
// half as tall again, or a 2:3 picture at a frame's height is too narrow to read beside its caption.
const tileHeight = {
  poster: "[--tile-art:calc(var(--strip)*1.5)]",
  square: "[--tile-art:var(--strip)]",
  video: "[--tile-art:var(--strip)]",
  round: "[--tile-art:var(--strip)]",
} as const satisfies Record<ArtShape, string>;
// In a grid's cell (`framed`) the width follows the frame's shape, set outright so the caption wraps at its edge.
const tileWidth = {
  poster: "w-[calc(var(--tile-art)*2/3)]",
  square: "w-(--tile-art)",
  video: "w-[calc(var(--tile-art)*16/9)]",
  round: "w-(--tile-art)",
} as const satisfies Record<ArtShape, string>;

/**
 * One media item as a picture with a caption: its whole picture, how far it got as a line along its foot, then its
 * name on one line (the level before it while it plays) and one quiet meta line, and nothing else. It is one focus
 * stop whose press does its main verb; its other verbs, and where it leads (its series, channel or station: `related`),
 * wait in its menu, behind a "…" at the caption's end. Focus rings the picture. The shadcn catalog has no media tile and
 * Card breaks Flat, so it is the smallest Button composition. `className` sizes the tile, such as its picture's height
 * (`--tile-art`).
 */
export function MediaTile({
  title,
  meta,
  related,
  thumbnail,
  shape,
  own = shape,
  framed = false,
  logo = false,
  progress,
  badge,
  dim = false,
  source,
  className,
  href,
  onClick,
  disabled,
  menu = [],
  ...props
}: {
  title: string;
  meta?: string;
  /** Where it leads (its source, creator, series, station), as "Go to …" verbs at the end of its menu. */
  related?: Related;
  thumbnail?: string;
  /** Its list's majority shape: a poster shelf stands taller, and a grid's cell (`framed`) takes this shape. */
  shape: ArtShape;
  /** The item's own shape, its picture's until the picture says otherwise. */
  own?: ArtShape;
  /** In a grid's cell: the frame is `shape`, and a picture of another shape is contained in it rather than cropped. */
  framed?: boolean;
  /** A logo (a station's, a channel's) sits on a square plate with its margins, whatever the picture's shape. */
  logo?: boolean;
  progress?: number;
  /** A word over the artwork's corner: "New" on a followed list's latest. */
  badge?: string;
  /** Not available now (an offline channel): the artwork dims. */
  dim?: boolean;
  /** Its addresses (a page's URL; a station's `radio:{id}` and stream URL): while it is what plays, the level shows before its name. */
  source?: string | readonly (string | undefined)[];
  href?: string;
  onClick?: MouseEventHandler<HTMLElement>;
  /** The item's other verbs, in its menu: its "…", right-click, a long press or a held OK. */
  menu?: MenuAction[];
} & Omit<ComponentProps<typeof Button>, "title" | "children" | "asChild" | "onClick">) {
  const options = useItemMenu([...menu, ...useRelatedMenu(related)]);
  const level = useLevel(source);
  const mark = useArtwork(logo ? thumbnail : undefined);
  // A plate and a circle are square; any other picture is as wide as its own proportions, read once it loads.
  const square = logo || own === "round";
  const [artRef, measured] = useArtRatio(square || framed ? undefined : thumbnail, shapeRatio[own]);
  const contained = logo || (framed && !fillsFrame(own, shape));
  const body = (
    <>
      <span
        data-tile-art
        data-own={own}
        className={cn(
          "relative block h-(--tile-art) overflow-hidden rounded-sm bg-background has-[img:not([data-loaded])]:bg-muted",
          framed
            ? cn(artAspect[shape], tileWidth[shape], !fillsFrame(own, shape) && "rounded-none")
            : "w-[min(calc(100vw-2*var(--gutter)),calc(var(--tile-art)*var(--tile-ratio)))]",
          !framed && own === "round" && "rounded-full",
          framed && own === "round" && shape !== "round" && "flex items-center",
          logo && mark?.clear !== false && "bg-neutral-500 [&>img]:bg-transparent",
          logo && "[&>img]:p-[14%]",
          dim && "[&>.media-artwork]:brightness-50 [&>.media-artwork]:grayscale",
        )}
      >
        <MediaArtwork
          named
          thumbnail={thumbnail}
          title={title}
          className={cn(
            "aspect-auto size-full bg-background",
            own === "round" && fillsFrame(own, shape) && "rounded-full",
            contained ? "object-contain" : "object-cover",
            framed && own === "round" && shape !== "round" && roundInFrame,
          )}
        />
        {progress != null && (
          <span aria-hidden="true" className="absolute inset-x-0 bottom-0 h-[3px] bg-black/50">
            <span
              className="block h-full bg-foreground"
              style={{ width: `${Math.min(1, Math.max(0, progress)) * 100}%` }}
            />
          </span>
        )}
        {badge && (
          <span className="absolute top-2 left-2 rounded-sm bg-foreground px-2 py-0.5 text-caption font-medium text-background">
            {badge}
          </span>
        )}
      </span>
      {/* The name on one line, room left at its end for the "…", then the meta line, as wide as the picture. */}
      <span data-tile-caption className="grid w-0 min-w-full content-start gap-caption">
        <span className="flex min-w-0 items-center gap-2 pe-6 tv:pe-0 touch:pe-8">
          {level === "moving" && <Level moving className="shrink-0 text-caption" />}
          <span title={title} className="min-w-0 truncate text-body font-medium">
            {title}
          </span>
        </span>
        {meta && (
          <span
            data-tile-meta
            className="line-clamp-2 min-w-0 text-meta wrap-anywhere text-muted-foreground"
          >
            {meta}
          </span>
        )}
      </span>
    </>
  );
  return (
    <div
      ref={square || framed ? undefined : artRef}
      data-tile
      data-tile-shape={shape}
      style={{ "--tile-ratio": square ? 1 : measured } as CSSProperties}
      {...options.item}
      className={cn(
        "relative grid w-fit grid-rows-[auto_auto] gap-y-2.5",
        tileHeight[shape],
        options.item.className,
        className,
      )}
    >
      <Button
        variant="ghost"
        data-media-tile
        {...options.target}
        asChild={!!href && !disabled}
        disabled={disabled}
        className="peer col-start-1 row-span-2 row-start-1 grid h-auto w-min grid-rows-subgrid items-stretch justify-start gap-2.5 rounded-none border-0 p-0 text-left font-normal whitespace-normal text-foreground hover:bg-transparent active:bg-transparent disabled:opacity-50"
        {...props}
        onClick={(event) => {
          if (href && onClick) {
            if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
              return;
            event.preventDefault();
          }
          onClick?.(event);
        }}
      >
        {href && !disabled ? <a href={detailHref(href)}>{body}</a> : body}
      </Button>
      {/* A "…" can't sit inside the tile's button, so it shares the caption's row (a subgrid) at the end of the name's line,
        off the picture. A pointer
        sees it while it is over the tile or focus is in it (index.css); touch always does. On the TV it is hidden and no
        focus stop, so Up and Down still go shelf to shelf and a held OK opens the menu, unless the press is disabled
        (nothing can play): then it is the tile's one stop, so its other verbs stay in reach. */}
      <ItemMenu
        data-tile-menu
        menu={options}
        title={title}
        tabIndex={isTvPresentation() && !disabled ? -1 : undefined}
        className="col-start-1 row-start-2 -me-2 -mt-[0.34375rem] size-8 self-start justify-self-end touch:-me-3 touch:-mt-[0.71875rem] touch:size-11"
      />
    </div>
  );
}
