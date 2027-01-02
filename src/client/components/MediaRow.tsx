import { MediaRow as Row } from "@avoid.quest/ui";
import type { ComponentProps, ReactNode } from "react";

import { detailHref, plainClick } from "@/detail-navigation";
import { cn } from "@/lib/utils";
import { lights } from "@/light";
import { isTvPresentation } from "@/session/presentation";

import { useLevel } from "./Level";
import { CoverFrame } from "./MediaArtwork";
import { useRelatedMenu, type Related } from "./MediaContext";
import { usePlayOn } from "./PlayOn";
import { ItemMenu, useItemMenu, type MenuAction } from "./RowMenu";

// oxlint-disable-next-line shadcn/no-restyle -- A row reaches 12 px past the column it stands in, on both sides.
const room = "min-h-15 px-3 pointer-coarse:min-h-15";

export const rowList = "-mx-3 grid content-start gap-0.5";

export function MediaList({ className, ...props }: ComponentProps<"ul">) {
  return (
    <ul
      className={cn(
        rowList,
        isTvPresentation() && "row-menus-always",
        className
      )}
      {...props}
    />
  );
}

type Props = {
  title: string;
  meta?: ReactNode;
  value?: ReactNode;
  art?: ReactNode;
  cover?: Pick<
    ComponentProps<typeof CoverFrame>,
    "shape" | "thumbnail" | "images"
  >;
  logo?: boolean;
  number?: number;
  related?: Related;
  children?: ReactNode;
  primary?: {
    label: string;
    onClick: () => void;
    disabled?: boolean;
    href?: string;
  };
  menu?: MenuAction[];
  actions?: ReactNode;
  pageFirst?: boolean;
  source?: string | readonly (string | undefined)[];
} & Omit<ComponentProps<"li">, "title" | "children" | "value">;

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
  const label =
    what && /^(?:Play|Continue)$/u.test(primary.label) ? on(what) : what;
  const press = {
    "data-play": "",
    "data-page-first": pageFirst || undefined,
    ...options.target,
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
      // oxlint-disable-next-line shadcn/require-static-classes -- Its menu says what a long press leaves alone.
      className={cn(room, options.item.className, className)}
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
          <a
            {...press}
            aria-label={label}
            href={detailHref(primary.href)}
            onClick={plainClick(primary.onClick)}
          />
        ) : (
          <button
            type="button"
            {...press}
            aria-label={label}
            onClick={primary.onClick}
          />
        ))
      }
      menu={
        options.shown.length > 0 && <ItemMenu menu={options} title={title} />
      }
      actions={actions}
    >
      {children}
    </Row>
  );
}

const pictureIn = (row: HTMLElement) =>
  [...row.querySelectorAll<HTMLImageElement>("[data-row-art] img")].at(-1)
    ?.src || undefined;
