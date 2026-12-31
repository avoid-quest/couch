import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Button } from "@avoid.quest/ui";
import { apiSend } from "@/api/client";
import { Problem } from "@/components/Problem";
import { useShell } from "@/sections/shell/shell-context";
import { useSessionGate } from "@/session/session-context";

// Core keeps no more.
const maxLists = 100;

/** Keeps the evening as a list, to play together again: what played, what plays and what is still to come. */
export function SaveUpNext({ listCount }: { listCount: number }) {
  const { credentials } = useShell();
  const { state, connected } = useSessionGate();
  const client = useQueryClient();
  const save = useMutation({
    // Core names it by its day.
    mutationFn: () => apiSend(credentials, "/api/playlists", {}, "POST", 30_000),
    onSuccess: () => client.invalidateQueries({ queryKey: ["playlists"] }),
  });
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
        Save Up next as list
      </Button>
      {isFull && (
        <p className="text-meta text-muted-foreground">{maxLists}-list limit. Delete one first.</p>
      )}
      <Problem what="Couldn't save this list." error={save.error} onRetry={() => save.mutate()} />
    </div>
  );
}
