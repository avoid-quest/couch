import { Skeleton } from "@avoid.quest/ui";
import type { CSSProperties } from "react";
import type { ArtShape } from "@/art-shape";
import { shapeRatio } from "@/art-shape";
import { cn } from "@/lib/utils";
import { rowList } from "./MediaRow";

// One line of type as a bar at its own height, so a skeleton row or tile is as tall as what replaces it.
const line = (height: string, bar: string) => (
  <div className={cn("flex items-center", height)}>
    <Skeleton className={bar} />
  </div>
);
/** Rows that aren't here yet, as high as those that come. Cached content stays while it is read again. */
export function MediaRowsSkeleton({
  count = 5,
  label = "Loading items…",
}: {
  count?: number;
  label?: string;
}) {
  return (
    <div role="status" aria-label={label} className={rowList} data-loading="rows">
      <span className="sr-only">{label}</span>
      {Array.from({ length: count }, (_, index) => (
        <div key={index} aria-hidden="true" className="flex min-h-15 items-center gap-4 px-3">
          <Skeleton data-row-art />
          <div className="flex-1">
            {line("h-[1.375rem]", "h-4 w-3/5 max-w-96")}
            {line("h-[1.125rem]", "h-3 w-2/5 max-w-64")}
          </div>
        </div>
      ))}
    </div>
  );
}

/** Tiles that aren't here yet, in a Shelf's or a Wall's list. */
export function MediaTilesSkeleton({
  shape = "video",
  count = 6,
}: {
  shape?: ArtShape;
  count?: number;
}) {
  return (
    <>
      {Array.from({ length: count }, (_, index) => (
        <li
          key={index}
          aria-hidden="true"
          data-tile
          data-loading="tile"
          style={{ "--tile-ratio": shapeRatio[shape] } as CSSProperties}
        >
          <Skeleton data-tile-art />
          <div className="mt-2.5">
            {line("h-[1.375rem]", "h-4 w-4/5")}
            {line("h-[1.125rem]", "h-3 w-3/5")}
          </div>
        </li>
      ))}
    </>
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
