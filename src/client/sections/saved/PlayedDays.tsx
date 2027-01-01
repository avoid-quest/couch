import { useMemo } from "react";
import { historyShape } from "@/art-shape";
import { MediaTile } from "@/components/MediaTile";
import { ShelfHeading, Wall } from "@/components/Shelf";
import { itemLocation } from "@/detail-navigation";
import { howFar } from "@/sections/home/continue";
import { useHistoryActions } from "@/sections/home/item-menus";
import type { HistoryItem } from "../../../shared/viewing";
import { playedCaption, playedIn, type Played } from "./played";

export function PlayedTile({
  played,
  stretch,
  pageFirst,
}: {
  played: Played;
  /** The heading it stands under. */
  stretch?: string;
  pageFirst: boolean;
}) {
  const { openDetails, menu } = useHistoryActions();
  const [item] = played;
  const { title, meta } = playedCaption(played, stretch);
  return (
    <MediaTile
      data-history-details={item.mediaId}
      data-page-first={pageFirst || undefined}
      shape={historyShape(item)}
      title={title}
      meta={meta}
      progress={item.watched ? undefined : howFar(item)}
      source={item.url}
      thumbnail={item.thumbnail}
      images={item.images}
      aria-label={`Details ${title}, ${meta}`}
      href={itemLocation("history", item.mediaId)}
      onClick={() => openDetails(item)}
      menu={menu(item, false)}
    />
  );
}

/** What was played, latest first. */
export function PlayedDays({ items }: { items: HistoryItem[] }) {
  const stretches = useMemo(() => playedIn(items), [items]);
  return (
    <div className="grid min-w-0 gap-8">
      {stretches.map(({ stretch, played }, index) => (
        <section key={stretch} aria-label={stretch} className="grid min-w-0 gap-stack">
          <ShelfHeading title={stretch} />
          <Wall even label={stretch}>
            {played.map((one, place) => (
              <PlayedTile
                key={one[0].mediaId}
                played={one}
                stretch={stretch}
                pageFirst={index === 0 && place === 0}
              />
            ))}
          </Wall>
        </section>
      ))}
    </div>
  );
}
