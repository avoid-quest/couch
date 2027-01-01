import type { MenuAction } from "@/components/RowMenu";
import { queueItemLocation, useDetailNavigation } from "@/detail-navigation";
import { browserActions, queuePageUrl } from "@/original-page";
import type { useSave } from "@/sections/saved/save";
import { playbackControls } from "@/session/playback-controls";
import { useOptionalSessionGate } from "@/session/session-context";

import type { Action, QueueEntry } from "../../../shared/protocol";

export type QueueActionsProps = {
  save: ReturnType<typeof useSave>;
  entry: QueueEntry;
  index: number;
  queue: readonly QueueEntry[];
  connected: boolean;
  run: (action: Action) => Promise<boolean>;
  firstUpcomingIndex: number;
  lastUpcomingIndex: number;
};

export function useQueueActions(props?: QueueActionsProps): MenuAction[] {
  const details = useDetailNavigation();
  const session = useOptionalSessionGate();
  if (!props || !playbackControls(session?.state).queue) return [];
  const {
    save,
    entry,
    index,
    queue,
    connected,
    run,
    firstUpcomingIndex,
    lastUpcomingIndex,
  } = props;
  const upcoming =
    index >= firstUpcomingIndex && firstUpcomingIndex < lastUpcomingIndex;
  const before = index > firstUpcomingIndex ? queue[index - 1] : undefined;
  return [
    ...(!entry.liveSourceId
      ? [
          {
            label: "Details",
            run: () => details.open(queueItemLocation(entry)),
          },
        ]
      : []),
    ...(upcoming && before
      ? [
          {
            label: "Play next",
            disabled: !connected,
            run: () =>
              void run({
                type: "move",
                entryId: entry.id,
                beforeEntryId: queue[firstUpcomingIndex]?.id ?? null,
              }),
          },
          {
            label: "Earlier",
            disabled: !connected,
            run: () =>
              void run({
                type: "move",
                entryId: entry.id,
                beforeEntryId: before.id,
              }),
          },
        ]
      : []),
    ...(upcoming && index < lastUpcomingIndex
      ? [
          {
            label: "Later",
            disabled: !connected,
            run: () =>
              void run({
                type: "move",
                entryId: entry.id,
                beforeEntryId: queue[index + 2]?.id ?? null,
              }),
          },
        ]
      : []),
    ...(!entry.liveSourceId ? [save({ kind: "queued", item: entry })] : []),
    ...browserActions(queuePageUrl(entry)),
    {
      label: "Remove",
      disabled: !connected,
      run: () => void run({ type: "remove", entryId: entry.id }),
    },
  ];
}
