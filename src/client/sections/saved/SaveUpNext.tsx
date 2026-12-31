import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Button } from "@avoid.quest/ui";
import { apiSend } from "@/api/client";
import { Problem } from "@/components/Problem";
import { useShell } from "@/sections/shell/shell-context";
import { useSessionGate } from "@/session/session-context";
import { upcomingQueue } from "../../../shared/queue";

// Core keeps no more.
const maxLists = 100;

/** Keeps what is in Up next as a list, to play together again. */
export function SaveUpNext({ listCount }: { listCount: number }) {
  const { credentials } = useShell();
  const { state, connected } = useSessionGate();
  const client = useQueryClient();
  const save = useMutation({
    mutationFn: () => {
      const name = `Up next, ${new Date().toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}`;
      return apiSend(credentials, "/api/playlists", { name, scope: "upNext" }, "POST", 30_000);
    },
    onSuccess: () => client.invalidateQueries({ queryKey: ["playlists"] }),
  });
  const upNextCount = upcomingQueue(state).length;
  const isFull = listCount >= maxLists;
  // With nothing in Up next and no lists either, the empty list says it all.
  if (!upNextCount && !listCount) return null;
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button
        variant="secondary"
        disabled={!connected || save.isPending || !upNextCount || isFull}
        title={!upNextCount ? "Queue something first" : undefined}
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
