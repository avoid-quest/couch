import { Button, Input } from "@avoid.quest/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type RefObject } from "react";

import { apiSend } from "@/api/client";
import { playlistQuery, playlistsQuery } from "@/api/playlists";
import { Pane } from "@/components/Pane";
import { Problem } from "@/components/Problem";
import { useRemovals } from "@/sections/saved/removals";
import { useOptionalSessionGate } from "@/session/session-context";

import type { SavedPlaylist } from "../../../shared/playlists";
import type { QueueEntry } from "../../../shared/protocol";
import { usePlaying } from "./usePlaying";

export type Target = { path: string; body: object; isNew?: boolean };

export function AddToList({
  place,
  entry,
  onClose,
}: {
  place: RefObject<HTMLElement | null>;
  entry: QueueEntry | null;
  onClose: () => void;
}) {
  const { credentials, connected } = usePlaying();
  const open = !!entry;
  const client = useQueryClient();
  const session = useOptionalSessionGate();
  const removals = useRemovals(credentials);
  const [name, setName] = useState("");
  const lists = useQuery({
    ...playlistsQuery(credentials),
    enabled: open && connected,
  });
  const add = useMutation({
    mutationFn: ({ path, body }: Target) =>
      apiSend<{ playlist: SavedPlaylist }>(
        credentials,
        path,
        { ...body, entryId: entry?.id },
        "POST",
        20_000
      ),
    onSuccess: async ({ playlist: { id, revision, entries } }, { isNew }) => {
      onClose();
      setName("");
      const undo = async () => {
        if (isNew) return removals.takeBack({ kind: "list", id, revision });
        const { playlist } = await client.query({
          ...playlistQuery(credentials, id),
          staleTime: 0,
        });
        await apiSend(credentials, `/api/playlists/${encodeURIComponent(id)}`, {
          revision: playlist.revision,
          operation: "remove",
          entryId: entries.at(-1)?.id,
        });
      };
      session?.offerUndo("Added to the list", undo);
      await client.invalidateQueries({ queryKey: ["playlists"] });
    },
  });
  return (
    <Pane
      anchor={place}
      title="Add to a list"
      open={open}
      onOpenChange={() => {
        add.reset();
        onClose();
      }}
    >
      <ul className="grid">
        {lists.data?.playlists.map(
          ({ id, name: listName, entryCount, revision }) => (
            <li key={id}>
              <Button
                variant="ghost"
                className="h-11 w-full justify-between gap-3 font-normal"
                disabled={!connected || add.isPending}
                onClick={() =>
                  add.mutate({
                    path: `/api/playlists/${encodeURIComponent(id)}`,
                    body: { revision, operation: "add" },
                  })
                }
              >
                <span className="truncate">{listName}</span>
                <span className="text-muted-foreground tabular-nums">
                  {entryCount}
                </span>
              </Button>
            </li>
          )
        )}
      </ul>
      <form
        className="flex items-center gap-2 pt-2"
        onSubmit={(event) => {
          event.preventDefault();
          const list = name.trim();
          if (list)
            add.mutate({
              path: "/api/playlists",
              body: { name: list },
              isNew: true,
            });
        }}
      >
        <Input
          aria-label="New list"
          placeholder="New list"
          value={name}
          maxLength={80}
          onChange={(event) => setName(event.target.value)}
        />
        <Button
          type="submit"
          disabled={!connected || add.isPending || !name.trim()}
        >
          Create
        </Button>
      </form>
      <Problem
        className="pt-2"
        what="Couldn't add it."
        error={add.error ?? lists.error}
      />
    </Pane>
  );
}
