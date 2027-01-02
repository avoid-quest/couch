import { MediaRow } from "@avoid.quest/ui";
import { SortableHandle } from "@avoid.quest/ui/sortable";
import type { LucideIcon } from "lucide-react";
import { memo, type ComponentProps } from "react";

import { artAspect, entryShape, shapeRatio, type ArtShape } from "@/art-shape";
import { MediaArtwork, useArtRatio } from "@/components/MediaArtwork";
import { useRelatedMenu } from "@/components/MediaContext";
import { ItemMenu, useItemMenu } from "@/components/RowMenu";
import { queueItemLocation, useDetailNavigation } from "@/detail-navigation";
import { cn } from "@/lib/utils";
import { metaLine } from "@/media-caption";
import { browserActions, queuePageUrl } from "@/original-page";

import type { QueueEntry } from "../../../shared/protocol";
import { useQueueActions, type QueueActionsProps } from "./QueueActions";

export const QueueRow = memo(function QueueRow({
  entry,
  sign,
  shape,
  meta,
  time,
  onPlay,
  onClose,
  disabled,
  index = -1,
  verbs,
  quiet = false,
  moves = false,
  className,
  ...sorted
}: {
  entry: QueueEntry;
  sign?: LucideIcon;
  shape: ArtShape;
  meta?: string;
  time?: string;
  onPlay?: (entry: QueueEntry) => void;
  onClose?: () => void;
  disabled?: boolean;
  index?: number;
  verbs?: Omit<QueueActionsProps, "entry" | "index">;
  quiet?: boolean;
  moves?: boolean;
} & Pick<ComponentProps<"li">, "ref" | "style" | "className">) {
  const details = useDetailNavigation();
  const actions = useQueueActions(verbs && { ...verbs, entry, index });
  const related = useRelatedMenu({
    collection: entry.collection,
    creator: entry.creator,
    radio: entry.source.startsWith("radio:")
      ? { id: entry.source.slice(6), title: entry.title }
      : undefined,
  });
  const options = useItemMenu([
    ...(verbs
      ? actions
      : [
          {
            label: "Details",
            run: () => details.open(queueItemLocation(entry)),
          },
          ...browserActions(queuePageUrl(entry)),
        ]),
    ...related,
  ]);
  const [art, ratio] = useArtRatio(
    entry.thumbnail,
    shapeRatio[entryShape(entry)]
  );
  const fills = Math.abs(Math.log(ratio / shapeRatio[shape])) < 0.1;
  const press = onPlay
    ? {
        "data-play": "",
        "aria-label": `Play ${entry.title}`,
        onClick: () => onPlay(entry),
      }
    : {
        "data-plays-now": "",
        "aria-label": `${entry.title}, close Up next`,
        onClick: onClose,
      };
  return (
    <MediaRow
      {...sorted}
      {...options.item}
      data-nav-row
      data-side-row
      data-queue-entry-id={onPlay ? entry.id : undefined}
      className={cn(
        // oxlint-disable-next-line shadcn/no-restyle -- What comes by itself is grey; a row has no tone in kit.
        quiet && "text-muted-foreground",
        // oxlint-disable-next-line shadcn/require-static-classes -- Its menu says what a long press leaves alone.
        options.item.className,
        className
      )}
      title={entry.title}
      subtitle={metaLine(entry.subtitle, meta)}
      meta={time && <span title={`Estimated start ${time}`}>{time}</span>}
      disabled={disabled}
      artwork={
        <span
          ref={art}
          aria-hidden="true"
          className={cn(
            "bg-muted block h-12 overflow-hidden rounded-sm *:size-full",
            artAspect[shape],
            fills ? "[&_img]:object-cover" : "[&_img]:object-contain"
          )}
        >
          <MediaArtwork
            thumbnail={entry.thumbnail}
            images={entry.images}
            title={entry.title}
            sign={sign}
          />
        </span>
      }
      render={
        onPlay || onClose ? (
          <button type="button" {...options.target} {...press} />
        ) : undefined
      }
      menu={<ItemMenu menu={options} title={entry.title} />}
      actions={moves && <SortableHandle className="tv:hidden" />}
    />
  );
});
