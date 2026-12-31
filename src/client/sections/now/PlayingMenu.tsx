import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BookmarkIcon } from "lucide-react";
import { Button } from "@avoid.quest/ui";
import { apiSend } from "@/api/client";
import { forLaterQuery } from "@/api/for-later";
import { useRelatedMenu } from "@/components/MediaContext";
import { ItemMenu, useItemMenu, type MenuAction } from "@/components/RowMenu";
import { cn } from "@/lib/utils";
import { browserActions, queuePageUrl } from "@/original-page";
import { useHomeVerb } from "@/sections/home/home-rows";
import { useStationSave } from "@/sections/home/on-air";
import { useRemovals } from "@/sections/saved/removals";
import { failed } from "@/toasts";
import { useRoomForText } from "@/useDesktop";
import type { ForLaterItem } from "../../../shared/for-later";
import type { QueueEntry } from "../../../shared/protocol";
import { AddToList } from "./AddToList";
import { usePlayerCopy } from "./usePlayerCopy";
import { usePlaying } from "./usePlaying";

const target = "size-(--player-target) shrink-0";

/** Whether what plays is in Saved, and the press that puts it there or takes it out. */
function usePlayingSave() {
  const { credentials, connected, current } = usePlaying();
  const { stationInfo } = usePlayerCopy();
  const client = useQueryClient();
  const removals = useRemovals(credentials);
  const saveStation = useStationSave();
  const later = useQuery({ ...forLaterQuery(credentials), enabled: connected });
  const page = current && queuePageUrl(current);
  const item = page ? later.data?.items.find(({ url }) => url === page) : undefined;
  // Try again means what was pressed: by then another may play.
  const toggle = useMutation({
    mutationFn: async ({ entry, item }: { entry: QueueEntry; item?: ForLaterItem }) => {
      if (item) return removals.fromLater(item);
      const reference = { kind: "queue", id: entry.id };
      await apiSend(credentials, "/api/for-later", { reference }, "POST", 20_000);
      await client.invalidateQueries({ queryKey: forLaterQuery(credentials).queryKey });
    },
    onError: (error, pressed) =>
      failed(pressed.item ? "Couldn't remove" : "Couldn't save", error, {
        about: pressed.entry,
        retry: () => toggle.mutate(pressed),
      }),
  });
  if (stationInfo) return saveStation(stationInfo);
  return {
    saved: !!item,
    disabled: !connected || !later.data || toggle.isPending,
    run: () => {
      if (current) toggle.mutate({ entry: current, item });
    },
  };
}

/** What one can do with what plays, as with any item: Save beside it, the rest in its menu. */
export function PlayingMenu({ infoShown, onInfo }: { infoShown: boolean; onInfo: () => void }) {
  const { current, title, station, connected, osd } = usePlaying();
  const { page } = usePlayerCopy();
  const homeVerb = useHomeVerb();
  const { saved, disabled, run } = usePlayingSave();
  // Over a picture a phone's title needs the room, so there Save is in the menu.
  const hasSign = useRoomForText() || !osd;
  const [listing, setListing] = useState<QueueEntry | null>(null);
  const place = useRef<HTMLSpanElement>(null);
  const related = useRelatedMenu({
    creator: current?.creator,
    collection: current?.collection,
    radio: station,
  });
  const actions: MenuAction[] = [
    ...(hasSign ? [] : [{ label: saved ? "Saved" : "Save", pressed: saved, disabled, run }]),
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
      {hasSign && (
        <Button
          variant="ghost"
          size="icon-lg"
          className={target}
          aria-label={saved ? "Remove from Saved" : "Save"}
          title={saved ? "Remove from Saved" : "Save"}
          disabled={disabled}
          onClick={run}
        >
          <BookmarkIcon aria-hidden="true" className={cn(saved && "fill-current")} />
        </Button>
      )}
      <ItemMenu
        menu={menu}
        title={title ?? current.title}
        runAfterClose
        size="icon-lg"
        className={target}
      />
      <AddToList place={place} entry={listing} onClose={() => setListing(null)} />
    </span>
  );
}
