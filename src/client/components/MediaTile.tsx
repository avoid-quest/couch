import { Predicate } from "effect";
import type { CSSProperties, HTMLAttributes, MouseEventHandler } from "react";

import { shapeRatio, type ArtShape } from "@/art-shape";
import { MediaArtwork, useArtRatio } from "@/components/MediaArtwork";
import { coverAt } from "@/cover";
import { detailHref, plainClick } from "@/detail-navigation";
import { lights } from "@/light";
import { isTvPresentation } from "@/session/presentation";

import type { CoverSizes } from "../../shared/media";
import { ArtLevel, useLevel } from "./Level";
import { ItemMenu, useItemMenu, type MenuAction } from "./RowMenu";

export function MediaTile({
  title,
  meta,
  thumbnail,
  images,
  shape,
  logo = false,
  progress,
  after,
  source,
  href,
  onClick,
  disabled,
  menu = [],
  ...press
}: {
  title: string;
  meta?: string;
  thumbnail?: string;
  images?: CoverSizes;
  shape: ArtShape;
  logo?: boolean;
  after?: string;
  progress?: number;
  source?: string | readonly (string | undefined)[];
  href?: string;
  onClick?: MouseEventHandler<HTMLElement>;
  menu?: MenuAction[];
  disabled?: boolean;
} & Omit<
  HTMLAttributes<HTMLElement>,
  "title" | "children" | "onClick" | "className"
>) {
  const options = useItemMenu(
    menu.filter(({ label }) => !/^(Play next|Open in)/.test(label))
  );
  const level = useLevel(source);
  const [art, ratio] = useArtRatio(
    logo ? undefined : thumbnail,
    shapeRatio[shape],
    images
  );
  const body = (
    <>
      <span data-tile-art data-logo={logo || undefined}>
        <MediaArtwork thumbnail={thumbnail} images={images} title={title} />
        {Predicate.isNotNullish(progress) && (
          <span
            aria-hidden="true"
            data-tile-progress
            style={
              { "--done": Math.min(1, Math.max(0, progress)) } as CSSProperties
            }
          />
        )}
        <ArtLevel level={level} />
      </span>
      <span title={title} className="text-body mt-2.5 line-clamp-2">
        {title}
      </span>
      <span
        title={meta}
        className="text-meta text-muted-foreground line-clamp-2 min-h-[1lh]"
      >
        {meta}
      </span>
      {after && (
        <span className="text-meta text-muted-foreground block truncate">
          {after}
        </span>
      )}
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
        <a
          {...target}
          href={detailHref(href)}
          onClick={onClick && plainClick(onClick)}
        >
          {body}
        </a>
      ) : (
        <button type="button" {...target} disabled={disabled} onClick={onClick}>
          {body}
        </button>
      )}
      <ItemMenu
        data-tile-menu
        menu={options}
        title={title}
        tabIndex={isTvPresentation() && !disabled ? -1 : undefined}
      />
    </li>
  );
}
