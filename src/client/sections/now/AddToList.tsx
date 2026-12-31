import { useState, type RefObject } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, Input } from "@avoid.quest/ui";
import { apiSend } from "@/api/client";
import { playlistQuery, playlistsQuery } from "@/api/playlists";
import { Problem } from "@/components/Problem";
import { ToolPanel } from "@/components/ToolPanel";
import { useRemovals } from "@/sections/saved/removals";
import { useOptionalSessionGate } from "@/session/session-context";
import type { SavedPlaylist } from "../../../shared/playlists";
import type { QueueEntry } from "../../../shared/protocol";
import { usePlaying } from "./usePlaying";

type Target = { path: string; name: string; body: object; isNew?: boolean };

/** Which list an item joins: one of the house's, or a new one that starts with it. */
export function AddToList({
  place,
  entry,
  onClose,
}: {
  place: RefObject<HTMLElement | null>;
  /** What played when it was opened: by the time somebody has chosen, another may play. Null while it is closed. */
  entry: QueueEntry | null;
  onClose: () => void;
}) {
  const { credentials, connected } = usePlaying();
  const open = !!entry;
  const client = useQueryClient();
  const session = useOptionalSessionGate();
  const removals = useRemovals(credentials);
  const [name, setName] = useState("");
  const lists = useQuery({ ...playlistsQuery(credentials), enabled: open && connected });
  const add = useMutation({
    mutationFn: ({ path, body }: Target) =>
      apiSend<{ playlist: SavedPlaylist }>(
        credentials,
        path,
        { ...body, entryId: entry?.id },
        "POST",
        20_000,
      ),
    onSuccess: async ({ playlist: { id, revision, entries } }, { name, isNew }) => {
      onClose();
      setName("");
      const undo = async () => {
        if (isNew) return removals.takeBack({ kind: "list", id, revision });
        // Whatever else somebody changed in it since stays.
        const { playlist } = await client.fetchQuery({
          ...playlistQuery(credentials, id),
          staleTime: 0,
        });
        await apiSend(credentials, `/api/playlists/${encodeURIComponent(id)}`, {
          revision: playlist.revision,
          operation: "remove",
          entryId: entries.at(-1)?.id,
        });
      };
      session?.offerUndo(`Added to ${name}`, undo, entry ?? undefined);
      await client.invalidateQueries({ queryKey: ["playlists"] });
    },
  });
  return (
    <ToolPanel
      anchor={place}
      title="Add to a list"
      open={open}
      onOpenChange={() => {
        add.reset();
        onClose();
      }}
    >
      <ul className="grid">
        {lists.data?.playlists.map(({ id, name, entryCount, revision }) => (
          <li key={id}>
            <Button
              variant="ghost"
              className="h-11 w-full justify-between gap-3 font-normal"
              disabled={!connected || add.isPending}
              onClick={() =>
                add.mutate({
                  path: `/api/playlists/${encodeURIComponent(id)}`,
                  name,
                  body: { revision, operation: "add" },
                })
              }
            >
              <span className="truncate">{name}</span>
              <span className="text-muted-foreground tabular-nums">{entryCount}</span>
            </Button>
          </li>
        ))}
      </ul>
      <form
        className="flex items-center gap-2 pt-2"
        onSubmit={(event) => {
          event.preventDefault();
          const list = name.trim();
          if (list)
            add.mutate({ path: "/api/playlists", name: list, body: { name: list }, isNew: true });
        }}
      >
        <Input
          aria-label="New list"
          placeholder="New list"
          value={name}
          maxLength={80}
          onChange={(event) => setName(event.target.value)}
        />
        <Button type="submit" disabled={!connected || add.isPending || !name.trim()}>
          Create
        </Button>
      </form>
      <Problem className="pt-2" what="Couldn't add it." error={add.error ?? lists.error} />
    </ToolPanel>
  );
}
