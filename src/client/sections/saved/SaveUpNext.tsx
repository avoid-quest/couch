import { Button } from "@avoid.quest/ui";

import { useShell } from "@/sections/shell/shell-context";
import { useSessionGate } from "@/session/session-context";

import { useSaveEvening } from "./save";

const maxLists = 100;

export function SaveUpNext({ listCount }: { listCount: number }) {
  const { credentials } = useShell();
  const { state, connected } = useSessionGate();
  const save = useSaveEvening(credentials);
  const isEmpty = !state?.queue.some((entry) => !entry.liveSourceId);
  const isFull = listCount >= maxLists;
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
        <p className="text-meta text-muted-foreground">
          {maxLists}-list limit. Remove one first.
        </p>
      )}
    </div>
  );
}
