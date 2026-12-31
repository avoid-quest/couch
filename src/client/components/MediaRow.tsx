import type { ComponentProps, ReactNode } from "react";
import { detailHref, plainClick } from "@/detail-navigation";
import { cn } from "@/lib/utils";
import { lights } from "@/light";
import { ArtLevel, Level, useLevel } from "./Level";
import { useRelatedMenu, type Related } from "./MediaContext";
import { usePlayOn } from "./PlayOn";
import { ItemMenu, useItemMenu, type MenuAction } from "./RowMenu";

/** A list of rows. */
export function MediaList({ className, ...props }: ComponentProps<"ul">) {
  return <ul className={cn("rows", className)} {...props} />;
}

type Props = {
  title: string;
  /** One line under the name. */
  meta?: ReactNode;
  /** One value at the right edge: a time, a length, a state. */
  value?: ReactNode;
  /** Its picture, which every row crops to one size, so that the names stand under each other. */
  art?: ReactNode;
  /** A mark keeps its margins. */
  artFit?: "cover" | "contain";
  /** Its place in a list of songs, instead of a picture. */
  number?: number;
  /** Where it leads (its source, creator, series, station), as "Go to …" verbs at the end of its menu. */
  related?: Related;
  /** What stands under the line, such as how far one got. */
  children?: ReactNode;
  description?: string;
  /** The row's one main verb: Play, Resume or Open. A list's entries may have none. */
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

/**
 * Row: picture or number, name with one line, one value at the right edge. A press anywhere on it does its main verb.
 * With a mouse its "…" stands in the value's place while one points at it.
 */
export function MediaRow({
  title,
  meta,
  value,
  art,
  artFit = "cover",
  number,
  related,
  children,
  description,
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
  const label = primary && /^(Play|Resume)$/.test(primary.label) ? on(what!) : what;
  const body = (
    <>
      <span title={title} className="block truncate text-body">
        {title}
      </span>
      {meta && <span className="block truncate text-meta text-muted-foreground">{meta}</span>}
      {children}
      {description && (
        <span className="line-clamp-2 max-w-prose text-meta text-muted-foreground">
          {description}
        </span>
      )}
    </>
  );
  const press = {
    "data-play": "",
    "data-page-first": pageFirst || undefined,
    className:
      "block w-full min-w-0 cursor-pointer text-left disabled:cursor-default disabled:opacity-50",
    ...options.target,
    "aria-label": label,
    title: label !== what ? label : undefined,
  };
  return (
    <li
      data-nav-row
      {...props}
      {...options.item}
      onPointerMove={(event) => lights(pictureIn(event.currentTarget)).onPointerMove(event)}
      onFocus={(event) => lights(pictureIn(event.currentTarget)).onFocus()}
      className={cn("row", options.item.className, className)}
    >
      {number != null && (
        <span aria-hidden="true" className="w-5.5 text-body text-muted-foreground">
          {level ? <Level moving={level === "moving"} className="text-foreground" /> : number}
        </span>
      )}
      {art && (
        <span data-row-art data-logo={artFit === "contain" || undefined} aria-hidden="true">
          {art}
          <ArtLevel level={level} />
        </span>
      )}
      {!primary ? (
        <div className="min-w-0">{body}</div>
      ) : primary.href && !primary.disabled ? (
        <a {...press} href={detailHref(primary.href)} onClick={plainClick(primary.onClick)}>
          {body}
        </a>
      ) : (
        <button type="button" {...press} disabled={primary.disabled} onClick={primary.onClick}>
          {body}
        </button>
      )}
      {(value != null || actions || options.shown.length > 0) && (
        <span className="row-end">
          {value != null && <span data-row-value>{value}</span>}
          {actions}
          <ItemMenu data-row-menu menu={options} title={title} />
        </span>
      )}
    </li>
  );
}

const pictureIn = (row: HTMLElement) =>
  row.querySelector<HTMLImageElement>("[data-row-art] img")?.src || undefined;
