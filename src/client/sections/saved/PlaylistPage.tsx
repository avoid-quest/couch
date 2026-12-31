import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { DndContext } from "@dnd-kit/core";
import { SortableContext, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { Button, Input, Label } from "@avoid.quest/ui";
import { ApiError, apiSend } from "@/api/client";
import { playlistQuery } from "@/api/playlists";
import { Confirm } from "@/components/Confirm";
import { MediaList, MediaRow } from "@/components/MediaRow";
import { PageHeader } from "@/components/PageHeader";
import { PlayButton } from "@/components/PlayButton";
import { usePlayOn } from "@/components/PlayOn";
import { DidntLoad, Problem } from "@/components/Problem";
import type { MenuAction } from "@/components/RowMenu";
import { SortableRow, useDndSensors } from "@/lib/dnd";
import { useShell } from "@/sections/shell/shell-context";
import { useSessionGate } from "@/session/session-context";
import { formatDuration } from "@/time-format";
import { failed } from "@/toasts";
import { playOnQuery, type PlayOutput } from "../../../shared/play-on";
import type { PlaylistLoadMode, SavedPlaylist } from "../../../shared/playlists";
import { upcomingQueue } from "../../../shared/queue";
import { SavedEmpty, SavedStatus } from "./SavedStatus";
import { useRemovals } from "./removals";

const listPath = (id: string) => `/api/playlists/${encodeURIComponent(id)}`;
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

/** One list: play it, put its items in another order, take some out, name it, or fill it again from Up next. */
export function PlaylistPage({ id, onBack }: { id: string; onBack: () => void }) {
  const { credentials, available: canPlay } = useShell();
  const { state, connected, queue } = useSessionGate();
  const upNextCount = upcomingQueue(state).length;
  const removals = useRemovals(credentials);
  const queryClient = useQueryClient();
  const [rename, setRename] = useState<string | null>(null);
  const [replacing, setReplacing] = useState(false);
  const section = useRef<HTMLElement>(null);
  const sensors = useDndSensors();
  // The server bumps the playlists revision after every change, from any remote.
  const detail = useQuery({ ...playlistQuery(credentials, id), enabled: connected });
  // Deleted on another remote, it can't be tried again.
  const isGone = detail.error instanceof ApiError && detail.error.status === 404;
  const playlist = isGone ? null : (detail.data?.playlist ?? null);
  const loading = connected && detail.isPending;
  const loadError = connected && !playlist ? detail.error : null;
  const mutation = useMutation({
    mutationFn: ({ path, body }: { path: string; body: unknown }) =>
      apiSend<{ playlist?: SavedPlaylist } | undefined>(credentials, path, body, "POST", 30_000),
    onSuccess: (result) => {
      if (result?.playlist)
        queryClient.setQueryData(playlistQuery(credentials, result.playlist.id).queryKey, {
          playlist: result.playlist,
        });
    },
  });
  const pending = mutation.isPending;
  const disabled = !connected || pending;
  const write = (path: string, body: unknown) =>
    connected && !pending
      ? mutation.mutateAsync({ path, body }).catch(() => null)
      : Promise.resolve(null);
  // Focus the first selector that matches, after React commits.
  const focus = (...selectors: string[]) =>
    requestAnimationFrame(() => {
      for (const selector of selectors) {
        const target = section.current?.querySelector<HTMLElement>(selector);
        if (target) {
          target.focus();
          return;
        }
      }
    });
  const { play } = usePlayOn();
  const load = async (target: SavedPlaylist, mode: PlaylistLoadMode, on?: PlayOutput[]) => {
    const send = (on?: PlayOutput[]) =>
      write(`${listPath(target.id)}/load${playOnQuery(on)}`, { revision: target.revision, mode });
    await (mode === "play"
      ? play(async (on) => (await send(on)) ?? false, on)
      : queue(target.name, send));
  };
  const ways = (target: SavedPlaylist, count: number): MenuAction[] => [
    {
      label: "Play on",
      disabled: disabled || !canPlay || !count,
      playOn: (on) => void load(target, "play", on),
    },
    {
      label: "Play next",
      disabled: disabled || !count,
      run: () => void load(target, "next"),
    },
    { label: "Queue", disabled: disabled || !count, run: () => void load(target, "append") },
  ];
  const deleteList = async (target: SavedPlaylist) => {
    const { id, name, revision, updatedAt, source, entries } = target;
    const item = {
      id,
      name,
      revision,
      updatedAt,
      source,
      entryCount: entries.length,
      totalDuration: null,
    };
    onBack();
    await removals
      .fromSaved([{ key: id, kind: "list", item }], { title: name })
      .catch((reason) => failed("Couldn't delete", reason, { about: { title: name } }));
  };

  return (
    <section ref={section} aria-label="List">
      <PageHeader
        title={playlist?.name ?? "List"}
        back={{ label: "Lists", onClick: onBack }}
        actions={
          playlist && (
            <>
              <PlayButton
                size="default"
                title={playlist.name}
                label="Play"
                disabled={disabled || !canPlay || !playlist.entries.length}
                onPlay={() => void load(playlist, "play")}
                actions={ways(playlist, playlist.entries.length)}
              />
              <Button
                variant="ghost"
                disabled={disabled || !upNextCount}
                onClick={() => setReplacing(true)}
              >
                Update from Up next
              </Button>
              <Confirm
                open={replacing && !disabled && !!upNextCount}
                title={`Replace ${playlist.name}?`}
                description={`Its items become the ${upNextCount} in Up next.`}
                verb="Replace"
                // Its button can be off by then, when Up next ran out meanwhile.
                finalFocus={() =>
                  disabled || !upNextCount
                    ? document.querySelector<HTMLElement>("[data-back]")
                    : true
                }
                onCancel={() => setReplacing(false)}
                onConfirm={() => {
                  setReplacing(false);
                  void write(listPath(playlist.id), {
                    revision: playlist.revision,
                    operation: "saveQueue",
                    scope: "upNext",
                  });
                }}
              />
              <Button variant="ghost" disabled={disabled} onClick={() => void deleteList(playlist)}>
                Delete
              </Button>
            </>
          )
        }
      />
      <SavedStatus connected={connected} loading={loading} />
      {loadError && (
        <DidntLoad
          title={isGone ? "This list was deleted" : "This list didn't load"}
          error={isGone ? undefined : loadError}
          onRetry={isGone ? undefined : detail.refetch}
        />
      )}
      <Problem
        className="mb-4"
        what="Couldn't save this list."
        error={connected && mutation.error}
      />
      {playlist && !playlist.entries.length && (
        <SavedEmpty>This list is empty. Use Update from Up next to fill it.</SavedEmpty>
      )}
      {!!playlist?.entries.length && (
        <DndContext
          sensors={sensors}
          onDragEnd={({ active, over }) => {
            if (!over || active.id === over.id) return;
            const from = playlist.entries.findIndex((entry) => entry.id === String(active.id)),
              to = playlist.entries.findIndex((entry) => entry.id === String(over.id));
            if (from < 0 || to < 0) return;
            const beforeEntryId =
              to > from ? (playlist.entries[to + 1]?.id ?? null) : playlist.entries[to]!.id;
            void write(listPath(playlist.id), {
              revision: playlist.revision,
              operation: "move",
              entryId: String(active.id),
              beforeEntryId,
            });
          }}
        >
          <SortableContext
            items={playlist.entries.map((entry) => entry.id)}
            strategy={verticalListSortingStrategy}
          >
            <MediaList aria-label="List items">
              {playlist.entries.map((entry, index) => (
                <SortableRow key={entry.id} id={entry.id} label={`Reorder ${entry.title}`}>
                  {(drag) => (
                    <MediaRow
                      related={{ collection: entry.collection, creator: entry.creator }}
                      ref={drag.setNodeRef}
                      style={drag.style}
                      title={entry.title}
                      meta={
                        !entry.endless && entry.duration != null
                          ? formatDuration(entry.duration)
                          : undefined
                      }
                      actions={
                        <>
                          <Button
                            variant="ghost"
                            aria-label={`Remove ${entry.title} from list`}
                            disabled={disabled}
                            onClick={() =>
                              void write(listPath(playlist.id), {
                                revision: playlist.revision,
                                operation: "remove",
                                entryId: entry.id,
                              }).then((ok) => {
                                // Focus the row that took this one's place, or Back.
                                if (ok)
                                  focus(
                                    `[aria-label="List items"] > li:nth-child(${Math.min(index + 1, playlist.entries.length - 1)}) button:not(:disabled)`,
                                    "[data-back]",
                                  );
                              })
                            }
                          >
                            Remove
                          </Button>
                          {drag.handle}
                        </>
                      }
                    />
                  )}
                </SortableRow>
              ))}
            </MediaList>
          </SortableContext>
        </DndContext>
      )}
      {playlist && (
        <form
          className="mt-8 flex max-w-md flex-wrap items-end gap-2"
          data-nav-row
          onSubmit={(event) => {
            event.preventDefault();
            void write(listPath(playlist.id), {
              revision: playlist.revision,
              operation: "rename",
              name: (rename ?? playlist.name).trim(),
            }).then((ok) => {
              if (ok) setRename(null);
            });
          }}
        >
          <div className="grid min-w-0 flex-1 gap-2">
            <Label htmlFor="rename-playlist">Name</Label>
            <Input
              id="rename-playlist"
              value={rename ?? playlist.name}
              onChange={(event) => setRename(event.target.value)}
              maxLength={80}
              required
              autoComplete="off"
              disabled={disabled}
            />
          </div>
          <Button
            variant="outline"
            type="submit"
            disabled={disabled || !(rename ?? "").trim() || rename?.trim() === playlist.name}
          >
            Rename
          </Button>
        </form>
      )}
    </section>
  );
}
