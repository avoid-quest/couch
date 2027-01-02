import { Skeleton } from "@avoid.quest/ui";
import type { ReactElement } from "react";

import type { ArtShape } from "@/art-shape";
import { shapeRatio } from "@/art-shape";
import { cn } from "@/lib/utils";

import { rowList } from "./MediaRow";

const Line = ({
  small = false,
  bar,
}: {
  small?: boolean;
  bar: ReactElement;
}) => (
  <div className={cn("flex items-center", small ? "h-4.5" : "h-5.5")}>
    {bar}
  </div>
);

export function MediaRowsSkeleton({
  count = 5,
  label = "Loading items…",
}: {
  count?: number;
  label?: string;
}) {
  return (
    <div
      // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- An output holds words, and these are blocks.
      role="status"
      aria-label={label}
      className={rowList}
      data-loading="rows"
    >
      <span className="sr-only">{label}</span>
      {Array.from({ length: count }, (_, index) => (
        <div
          key={index}
          aria-hidden="true"
          className="flex min-h-15 items-center gap-4 px-3"
        >
          <Skeleton data-row-art />
          <div className="flex-1">
            <Line bar={<Skeleton className="h-4 w-3/5 max-w-96" />} />
            <Line small bar={<Skeleton className="h-3 w-2/5 max-w-64" />} />
          </div>
        </div>
      ))}
    </div>
  );
}

export function MediaTilesSkeleton({ shape = "video" }: { shape?: ArtShape }) {
  return (
    <>
      {Array.from({ length: 6 }, (_, index) => (
        <li
          key={index}
          aria-hidden="true"
          data-tile
          data-loading="tile"
          style={{ "--tile-ratio": shapeRatio[shape] }}
        >
          <Skeleton data-tile-art />
          <div className="mt-2.5">
            <Line bar={<Skeleton className="h-4 w-4/5" />} />
            <Line small bar={<Skeleton className="h-3 w-3/5" />} />
          </div>
        </li>
      ))}
    </>
  );
}

export function SettingsRowsSkeleton({ count = 3 }: { count?: number }) {
  return (
    <div
      // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- An output holds words, and these are blocks.
      role="status"
      aria-label="Loading settings…"
      data-loading="settings"
      className="@container"
    >
      {Array.from({ length: count }, (_, index) => (
        <div
          key={index}
          aria-hidden="true"
          className="border-border/60 flex min-h-16 items-center gap-6 border-b py-3"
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
