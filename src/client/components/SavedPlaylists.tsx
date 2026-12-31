import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { DndContext } from "@dnd-kit/core";
import { SortableContext, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { Button, Input, Label } from "@avoid.quest/ui";
import { DidntLoad, Problem } from "@/components/Problem";
import { MediaList, MediaRow } from "@/components/MediaRow";
import { usePlayOn } from "@/components/PlayOn";
import { PlayButton } from "@/components/PlayButton";
import type { MenuAction } from "@/components/RowMenu";
import { PageHeader } from "@/components/PageHeader";
import { SortableRow, useDndSensors } from "@/lib/dnd";
import { ApiError, apiSend } from "@/api/client";
import { playlistQuery, playlistsQuery } from "@/api/playlists";
import { useOptionalSessionGate } from "@/session/session-context";
import { formatDuration } from "@/time-format";
import { metaLine } from "@/media-caption";
import { SavedEmpty, SavedStatus } from "@/sections/saved/SavedStatus";
import type { PlaylistLoadMode, SavedPlaylist, SavedPlaylistSummary } from "../../shared/playlists";
import { providerNames } from "../../shared/providers";
import { Confirm } from "@/components/Confirm";
import { playOnQuery, type PlayOutput } from "../../shared/play-on";
import { savedUndoMs } from "../../shared/undo";

const summary = (list: SavedPlaylistSummary) =>
  metaLine(
    list.source && providerNames[list.source.provider],
    `${list.entryCount} ${list.entryCount === 1 ? "item" : "items"}`,
    list.totalDuration != null && formatDuration(list.totalDuration),
  );
const listPath = (id: string) => `/api/playlists/${encodeURIComponent(id)}`;
type Write = { path: string; body: unknown; method?: string };

/** Saved's Lists tab: lists kept from Up next or a source, and one list's detail. */
export function SavedPlaylists({
  origin,
  token,
  connected,
  canPlay,
  upNextCount,
  onFind,
}: {
  origin: string;
  token: string;
  connected: boolean;
  canPlay: boolean;
  upNextCount: number;
  onFind: () => void;
}) {
  const credentials = { origin, token };
  const session = useOptionalSessionGate();
  const queryClient = useQueryClient();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [rename, setRename] = useState<string | null>(null);
  const [replacing, setReplacing] = useState(false);
  const section = useRef<HTMLElement>(null);
  const sensors = useDndSensors();
  // The server bumps the playlists revision after every change, from any remote.
  const list = useQuery({ ...playlistsQuery(credentials), enabled: connected });
  const detail = useQuery({
    ...playlistQuery(credentials, selectedId ?? ""),
    enabled: connected && !!selectedId,
  });
  // A list deleted on another remote returns this one to all lists.
  const missing = detail.error instanceof ApiError && detail.error.status === 404;
  const openId = missing ? null : selectedId;
  const playlists = list.data?.playlists ?? [];
  const playlist = openId ? (detail.data?.playlist ?? null) : null;
  const loading = connected && (list.isPending || (!!openId && detail.isPending));
  const loadError = connected ? (list.error ?? (missing ? null : detail.error)) : null;
  const mutation = useMutation({
    mutationFn: ({ path, body, method = "POST" }: Write) =>
      apiSend<{ playlist?: SavedPlaylist; undoToken?: string } | undefined>(
        credentials,
        path,
        body,
        method,
        30_000,
      ),
    onSuccess: (result) => {
      if (result?.playlist)
        queryClient.setQueryData(playlistQuery(credentials, result.playlist.id).queryKey, {
          playlist: result.playlist,
        });
    },
  });
  const pending = mutation.isPending;
  const disabled = !connected || pending;
  const write = (path: string, body: unknown, method?: string) =>
    connected && !pending
      ? mutation.mutateAsync({ path, body, method }).catch(() => null)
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
  const select = (id: string | null) => {
    const previousId = openId;
    setSelectedId(id);
    setRename(null);
    mutation.reset();
    if (id) focus("[data-back]");
    else
      focus(
        `[data-playlist-id="${previousId}"] [data-play]`,
        "[data-play]",
        "button:not(:disabled)",
      );
  };
  const create = async () => {
    const name = `Up next, ${new Date().toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}`;
    await write("/api/playlists", { name, scope: "upNext" });
  };
  const { play } = usePlayOn();
  const load = async (
    target: { id: string; name: string; revision: number },
    mode: PlaylistLoadMode,
    on?: PlayOutput[],
  ) => {
    const send = (on?: PlayOutput[]) =>
      write(`${listPath(target.id)}/load${playOnQuery(on)}`, {
        revision: target.revision,
        mode,
      });
    await (mode === "play"
      ? play(async (on) => (await send(on)) ?? false, on)
      : session
        ? session.queue(target.name, send)
        : send());
  };
  const ways = (
    target: { id: string; name: string; revision: number },
    count: number,
  ): MenuAction[] => [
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
    const result = await write(listPath(target.id), { revision: target.revision }, "DELETE");
    if (!result) return;
    select(null);
    const undoToken = result.undoToken;
    if (undoToken && session)
      session.offerUndo(
        "Deleted this list",
        async () => {
          await apiSend(
            credentials,
            "/api/playlists/restore",
            { token: undoToken },
            "POST",
            30_000,
          );
        },
        { title: target.name },
        { until: Date.now() + savedUndoMs },
      );
  };
  const full = playlists.length >= 100;

  return (
    <section ref={section} aria-label="Lists">
      {!openId ? (
        <>
          {/* Save as list waits for something in Up next; with no lists either, the Empty says it all. */}
          <PageHeader
            title="Lists"
            hidden
            actions={
              (!!upNextCount || !!playlists.length) && (
                <Button
                  disabled={disabled || !upNextCount || full}
                  title={!upNextCount ? "Queue something first" : undefined}
                  onClick={() => void create()}
                >
                  Save as list
                </Button>
              )
            }
          />
          {connected && full && (
            <p className="mb-4 text-sm text-muted-foreground">100-list limit. Delete one first.</p>
          )}
          <SavedStatus connected={connected} loading={loading} />
          {loadError && (
            <DidntLoad title="Your lists didn't load" error={loadError} onRetry={list.refetch} />
          )}
          <Problem
            className="mb-4"
            what="Couldn't save this list."
            error={connected && mutation.error}
          />
          {connected && !loading && !loadError && !playlists.length && (
            <SavedEmpty title="No lists yet" action={<Button onClick={onFind}>Search</Button>}>
              Queue a few items, then choose Save as list to play them together again.
            </SavedEmpty>
          )}
          {!!playlists.length && (
            <MediaList>
              {playlists.map((item) => (
                <MediaRow
                  key={item.id}
                  data-playlist-id={item.id}
                  title={item.name}
                  meta={summary(item)}
                  primary={{ label: "Open", onClick: () => select(item.id), disabled }}
                  menu={[
                    {
                      label: "Play",
                      disabled: disabled || !canPlay || !item.entryCount,
                      run: () => void load(item, "play"),
                    },
                    ...ways(item, item.entryCount),
                  ]}
                />
              ))}
            </MediaList>
          )}
        </>
      ) : (
        <>
          <PageHeader
            title={playlist?.name ?? playlists.find((item) => item.id === openId)?.name ?? "List"}
            back={{ label: "Lists", onClick: () => select(null) }}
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
                  <Button
                    variant="ghost"
                    disabled={disabled}
                    onClick={() => void deleteList(playlist)}
                  >
                    Delete
                  </Button>
                </>
              )
            }
          />
          <SavedStatus connected={connected} loading={loading} />
          {loadError && (
            <DidntLoad title="This list didn't load" error={loadError} onRetry={detail.refetch} />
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
        </>
      )}
    </section>
  );
}
