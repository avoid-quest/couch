import { Button } from "@avoid.quest/ui";
import { useShell } from "@/sections/shell/shell-context";
import { useSessionGate } from "@/session/session-context";
import { useSaveEvening } from "./save";

// Core keeps no more.
const maxLists = 100;

/** Saves the evening from here too, where lists are. */
export function SaveUpNext({ listCount }: { listCount: number }) {
  const { credentials } = useShell();
  const { state, connected } = useSessionGate();
  const save = useSaveEvening(credentials);
  // What a device shares ends with it.
  const isEmpty = !state?.queue.some((entry) => !entry.liveSourceId);
  const isFull = listCount >= maxLists;
  // With nothing played or queued and no lists either, the empty list says it all.
  if (isEmpty && !listCount) return null;
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button
        variant="secondary"
        disabled={!connected || save.isPending || isEmpty || isFull}
        title={isEmpty ? "Play or queue something first" : undefined}
        onClick={() => save.mutate()}
      >
        Save Up next
      </Button>
      {isFull && (
        <p className="text-meta text-muted-foreground">{maxLists}-list limit. Remove one first.</p>
      )}
    </div>
  );
}
