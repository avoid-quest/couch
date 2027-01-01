import { useRef, useState } from "react";
import { BookmarkIcon } from "lucide-react";
import { Button } from "@avoid.quest/ui";
import { useRelatedMenu } from "@/components/MediaContext";
import { ItemMenu, useItemMenu, type MenuAction } from "@/components/RowMenu";
import { cn } from "@/lib/utils";
import { browserActions, queuePageUrl } from "@/original-page";
import { useHomeVerb } from "@/sections/home/home-rows";
import { useSave } from "@/sections/saved/save";
import { useRoomForText } from "@/useDesktop";
import type { QueueEntry } from "../../../shared/protocol";
import { AddToList } from "./AddToList";
import { usePlayerCopy } from "./usePlayerCopy";
import { usePlaying } from "./usePlaying";

const target = "shrink-0";

/** What one can do with what plays, as with any item: Save beside it, the rest in its menu. */
export function PlayingMenu({ infoShown, onInfo }: { infoShown: boolean; onInfo: () => void }) {
  const { credentials, current, title, station, connected, osd, canIdentify } = usePlaying();
  const { page, stationInfo } = usePlayerCopy();
  const homeVerb = useHomeVerb();
  const save = useSave(credentials);
  // Over a picture a phone's title needs the room, so there Save is in the menu.
  const hasSign = useRoomForText() || !osd;
  const [listing, setListing] = useState<QueueEntry | null>(null);
  const place = useRef<HTMLSpanElement>(null);
  const related = useRelatedMenu({
    creator: current?.creator,
    collection: current?.collection,
    radio: station,
  });
  const keep =
    current &&
    save(stationInfo ? { kind: "station", item: stationInfo } : { kind: "queued", item: current });
  const actions: MenuAction[] = [
    ...(hasSign || !keep ? [] : [keep]),
    // Its button is there, only without room on a phone's line.
    ...(hasSign || !canIdentify
      ? []
      : [
          {
            label: "Identify song",
            run: () =>
              document.querySelector<HTMLElement>("[data-identify-song-controls] button")?.click(),
          },
        ]),
    { label: "Add to a list", disabled: !connected, run: () => setListing(current ?? null) },
    { label: infoShown ? "Hide info" : "Info", run: onInfo },
    ...(page ? homeVerb(page) : []),
    ...(current ? browserActions(queuePageUrl(current)) : []),
    ...related,
  ];
  const menu = useItemMenu(actions);
  if (!current) return null;
  return (
    <span ref={place} className="-mr-2.5 flex shrink-0 items-center">
      {hasSign && keep && (
        <Button
          variant="ghost"
          size="icon"
          className={target}
          aria-label={keep.label}
          title={keep.label}
          disabled={keep.disabled}
          onClick={keep.run}
        >
          <BookmarkIcon aria-hidden="true" className={cn(keep.saved && "fill-current")} />
        </Button>
      )}
      <ItemMenu
        menu={menu}
        title={title ?? current.title}
        runAfterClose
        size="icon"
        className={target}
      />
      <AddToList place={place} entry={listing} onClose={() => setListing(null)} />
    </span>
  );
}
