import { useState, type RefObject } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, Input } from "@avoid.quest/ui";
import { apiSend } from "@/api/client";
import { playlistsQuery } from "@/api/playlists";
import { Problem } from "@/components/Problem";
import { ToolPanel } from "@/components/ToolPanel";
import { notice } from "@/toasts";
import type { QueueEntry } from "../../../shared/protocol";
import { usePlaying } from "./usePlaying";

type Target = { path: string; name: string; body: object };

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
  const [name, setName] = useState("");
  const lists = useQuery({ ...playlistsQuery(credentials), enabled: open && connected });
  const add = useMutation({
    mutationFn: ({ path, body }: Target) =>
      apiSend(credentials, path, { ...body, entryId: entry?.id }, "POST", 20_000),
    onSuccess: async (_, target) => {
      onClose();
      setName("");
      notice(`Added to ${target.name}`, entry?.title);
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
          if (list) add.mutate({ path: "/api/playlists", name: list, body: { name: list } });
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
