import type { ComponentProps, ReactNode } from "react";
import { MediaRow as Row } from "@avoid.quest/ui";
import { detailHref, plainClick } from "@/detail-navigation";
import { cn } from "@/lib/utils";
import { lights } from "@/light";
import { isTvPresentation } from "@/session/presentation";
import { useLevel } from "./Level";
import { CoverFrame } from "./MediaArtwork";
import { useRelatedMenu, type Related } from "./MediaContext";
import { usePlayOn } from "./PlayOn";
import { ItemMenu, useItemMenu, type MenuAction } from "./RowMenu";

/** Its rows reach a little past the page's side, so that what they hold stands on it. */
export const rowList = "-mx-3 grid content-start gap-0.5";

/** A list of rows. */
export function MediaList({ className, ...props }: ComponentProps<"ul">) {
  return (
    <ul
      // A remote points at nothing, so there a row's "…" always shows.
      className={cn(rowList, isTvPresentation() && "row-menus-always", className)}
      {...props}
    />
  );
}

type Props = {
  title: string;
  /** One line under the name. */
  meta?: ReactNode;
  /** One value at the right edge: a time, a length, a state. */
  value?: ReactNode;
  /** Its picture. The names stand under each other, whatever its shape. */
  art?: ReactNode;
  cover?: Pick<ComponentProps<typeof CoverFrame>, "shape" | "thumbnail" | "images">;
  /** A mark, which keeps its margins. */
  logo?: boolean;
  /** Its place in a list of songs, instead of a picture. */
  number?: number;
  /** Where it leads (its source, creator, series, station), as "Go to …" verbs at the end of its menu. */
  related?: Related;
  /** What stands under the line, such as how far one got. */
  children?: ReactNode;
  /** The row's one main verb: Play, Continue or Open. A list's entries may have none. */
  primary?: { label: string; onClick: () => void; disabled?: boolean; href?: string };
  /** Its other verbs, in its menu: its "…", right-click, a long press or a held OK. */
  menu?: MenuAction[];
  /** Controls on the row itself, at its end. */
  actions?: ReactNode;
  /** The page starts on it. */
  pageFirst?: boolean;
  /** Its addresses (a page's URL; a station's `radio:{id}` and stream URL): while it is what plays, it says so. */
  source?: string | readonly (string | undefined)[];
} & Omit<ComponentProps<"li">, "title" | "children" | "value">;

/** The shared row with Couch's menu, light and level. A press anywhere on it does its main verb. */
export function MediaRow({
  title,
  meta,
  value,
  art,
  cover = { shape: "video" },
  logo = false,
  number,
  related,
  children,
  primary,
  menu = [],
  actions,
  pageFirst = false,
  source,
  className,
  ...props
}: Props) {
  const options = useItemMenu([...menu, ...useRelatedMenu(related)]);
  const level = useLevel(source);
  const { on } = usePlayOn();
  const what = primary && `${primary.label} ${title}`;
  const label = primary && /^(Play|Continue)$/.test(primary.label) ? on(what!) : what;
  const press = {
    "data-play": "",
    "data-page-first": pageFirst || undefined,
    ...options.target,
    "aria-label": label,
    title: label !== what ? label : undefined,
  };
  return (
    <Row
      data-nav-row
      {...props}
      {...options.item}
      onPointerMove={(event) => {
        options.item.onPointerMove?.(event);
        lights(pictureIn(event.currentTarget)).onPointerMove();
      }}
      onFocus={(event) => lights(pictureIn(event.currentTarget)).onFocus()}
      className={cn("min-h-15 px-3 pointer-coarse:min-h-15", options.item.className, className)}
      title={title}
      subtitle={meta}
      meta={value}
      index={number}
      artwork={
        art && (
          <CoverFrame
            {...cover}
            thumbnail={logo ? undefined : cover.thumbnail}
            data-row-art
            data-logo={logo || undefined}
            aria-hidden="true"
          >
            {art}
          </CoverFrame>
        )
      }
      active={!!level}
      playing={level === "moving"}
      disabled={primary?.disabled}
      render={
        primary &&
        (primary.href && !primary.disabled ? (
          <a {...press} href={detailHref(primary.href)} onClick={plainClick(primary.onClick)} />
        ) : (
          <button type="button" {...press} onClick={primary.onClick} />
        ))
      }
      menu={options.shown.length > 0 && <ItemMenu menu={options} title={title} />}
      actions={actions}
    >
      {children}
    </Row>
  );
}

const pictureIn = (row: HTMLElement) =>
  [...row.querySelectorAll<HTMLImageElement>("[data-row-art] img")].at(-1)?.src || undefined;
