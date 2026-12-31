import { Skeleton } from "@avoid.quest/ui";
import type { ReactNode } from "react";
import { artAspect, type ArtShape } from "@/art-shape";
import { cn } from "@/lib/utils";

// One line of type as a bar at its own height, so a skeleton row or tile is as tall as what replaces it.
const line = (height: string, bar: string) => (
  <div className={cn("flex items-center", height)}>
    <Skeleton className={bar} />
  </div>
);
const rowArt = {
  video: "[--row-art:6rem]",
  square: "[--row-art:3.5rem]",
  round: "[--row-art:3.5rem]",
  poster: "[--row-art:2.5rem]",
} as const satisfies Record<ArtShape, string>;

/** Cold reads only, in MediaRow's geometry (a compact row is its artwork's height). Cached content stays mounted while Query revalidates it. */
export function MediaRowsSkeleton({
  compact = false,
  shape = compact ? "square" : "video",
  count = 5,
  label = "Loading items…",
}: {
  compact?: boolean;
  shape?: ArtShape;
  count?: number;
  label?: string;
}) {
  return (
    <div role="status" aria-label={label} className="@container border-t" data-loading="rows">
      <span className="sr-only">{label}</span>
      {Array.from({ length: count }, (_, index) => (
        <div
          key={index}
          aria-hidden="true"
          className={cn(
            "grid items-start border-b py-2",
            compact
              ? cn("gap-x-3 grid-cols-[var(--row-art)_minmax(0,1fr)]", rowArt[shape])
              : "gap-x-4 grid-cols-[5rem_minmax(0,1fr)] @md:grid-cols-[6rem_minmax(0,1fr)]",
          )}
        >
          <Skeleton className={cn("w-full rounded-sm", artAspect[shape])} />
          <div className="grid gap-caption px-2.5 py-1.5">
            {line("h-[1.3125rem]", "h-4 w-3/5 max-w-96")}
            {line("h-[1.125rem]", "h-3.5 w-2/5 max-w-64")}
            {!compact && line("h-7", "h-4 w-24")}
          </div>
        </div>
      ))}
    </div>
  );
}

/** Direct children of Shelf's ordered list, in MediaTile's geometry: its artwork's height, a title line and a meta line. */
export function MediaTilesSkeleton({
  shape = "video",
  count = 6,
  fluid = false,
}: {
  shape?: ArtShape;
  count?: number;
  fluid?: boolean;
}) {
  return (
    <>
      {Array.from({ length: count }, (_, index) => (
        <li
          key={index}
          aria-hidden="true"
          className="grid shrink-0 content-start gap-2"
          data-loading="tile"
        >
          <Skeleton
            className={cn(
              "rounded-md",
              artAspect[shape],
              fluid
                ? "w-full"
                : { poster: "h-60", square: "h-42", video: "h-36", round: "h-36" }[shape],
            )}
          />
          <div className="grid content-start gap-caption">
            {line("h-[1.3125rem]", "h-4 w-4/5")}
            {line("h-[1.125rem]", "h-3.5 w-3/5")}
          </div>
        </li>
      ))}
    </>
  );
}

/** Home's or a Details page's Stage while it loads: the dark room with the copy's bars at the bottom left, no picture yet. */
export function DetailSkeleton({
  home = false,
  trail,
}: {
  shape?: ArtShape;
  home?: boolean;
  trail?: ReactNode;
}) {
  return (
    <div
      role="status"
      aria-label={home ? "Loading your Home…" : "Loading details…"}
      data-loading="details"
      data-stage={home ? "home" : "details"}
      className="stage"
    >
      <div className="stage-copy w-full">
        {trail}
        <div aria-hidden="true" className="grid w-full gap-4">
          <Skeleton className="h-14 w-4/5" />
          <Skeleton className="h-5 w-2/5" />
          <div className="mt-2 flex flex-wrap gap-2">
            <Skeleton className="h-11 w-28 max-md:w-full" />
            <Skeleton className="h-11 w-20" />
            <Skeleton className="h-11 w-20" />
          </div>
        </div>
      </div>
    </div>
  );
}

export function SettingsRowsSkeleton({ count = 3 }: { count?: number }) {
  return (
    <div
      role="status"
      aria-label="Loading settings…"
      data-loading="settings"
      className="@container"
    >
      {Array.from({ length: count }, (_, index) => (
        <div
          key={index}
          aria-hidden="true"
          className="flex min-h-16 items-center gap-6 border-b border-border/60 py-3"
        >
          <div className="grid flex-1 gap-2">
            <Skeleton className="h-5 w-36 max-w-full" />
            <Skeleton className="h-4 w-48 max-w-full" />
          </div>
          <Skeleton className="h-control w-24" />
        </div>
      ))}
    </div>
  );
}
