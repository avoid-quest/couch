import { Button, Input, Label, Confirm } from "@avoid.quest/ui";
import {
  SortableHandle,
  SortableItem,
  SortableList,
} from "@avoid.quest/ui/sortable";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Predicate } from "effect";
import { useRef, useState } from "react";

import { ApiError, apiSend } from "@/api/client";
import { playlistQuery } from "@/api/playlists";
import { MediaRowsSkeleton } from "@/components/LoadingMedia";
import { MediaList, MediaRow } from "@/components/MediaRow";
import { PageHeader } from "@/components/PageHeader";
import { PlayButton } from "@/components/PlayButton";
import { usePlayOn } from "@/components/PlayOn";
import { DidntLoad, Problem } from "@/components/Problem";
import type { MenuAction } from "@/components/RowMenu";
import { useShell } from "@/sections/shell/shell-context";
import { useSessionGate } from "@/session/session-context";
import { formatRuntime } from "@/time-format";

import { playOnQuery, type PlayOutput } from "../../../shared/play-on";
import type {
  PlaylistLoadMode,
  SavedPlaylist,
} from "../../../shared/playlists";
import { upcomingQueue } from "../../../shared/queue";
import { useRemovals } from "./removals";
import { SavedEmpty } from "./SavedStatus";

const listPath = (id: string) => `/api/playlists/${encodeURIComponent(id)}`;

function PlaylistHeaderActions({
  playlist,
  disabled,
  canPlay,
  upNextCount,
  onLoad,
  onReplace,
  onDelete,
}: {
  playlist: SavedPlaylist;
  disabled: boolean;
  canPlay: boolean;
  upNextCount: number;
  onLoad: (mode: PlaylistLoadMode, on?: PlayOutput[]) => void;
  onReplace: () => void;
  onDelete: () => void;
}) {
  const [replacing, setReplacing] = useState(false);
  const count = playlist.entries.length;
  const ways: MenuAction[] = [
    {
      label: "Play on",
      disabled: disabled || !canPlay || !count,
      playOn: (on) => onLoad("play", on),
    },
    {
      label: "Play next",
      disabled: disabled || !count,
      run: () => onLoad("next"),
    },
    {
      label: "Queue",
      disabled: disabled || !count,
      run: () => onLoad("append"),
    },
  ];
  return (
    <>
      <PlayButton
        title={playlist.name}
        label="Play"
        disabled={disabled || !canPlay || !count}
        onPlay={() => onLoad("play")}
        actions={ways}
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
        finalFocus={() =>
          disabled || !upNextCount
            ? document.querySelector<HTMLElement>("[data-back]")
            : true
        }
        onCancel={() => setReplacing(false)}
        onConfirm={() => {
          setReplacing(false);
          onReplace();
        }}
      />
      <Button variant="ghost" disabled={disabled} onClick={onDelete}>
        Remove from Saved
      </Button>
    </>
  );
}

function PlaylistRenameForm({
  playlist,
  disabled,
  onRename,
}: {
  playlist: SavedPlaylist;
  disabled: boolean;
  onRename: (name: string) => Promise<unknown>;
}) {
  const [rename, setRename] = useState<string | null>(null);
  return (
    <form
      className="mt-8 flex max-w-md flex-wrap items-end gap-2"
      data-nav-row
      onSubmit={(event) => {
        event.preventDefault();
        void onRename((rename ?? playlist.name).trim()).then((ok) => {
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
        disabled={
          disabled || !(rename ?? "").trim() || rename?.trim() === playlist.name
        }
      >
        Rename
      </Button>
    </form>
  );
}

function PlaylistEntries({
  playlist,
  connected,
  disabled,
  onMove,
  onRemove,
}: {
  playlist: SavedPlaylist;
  connected: boolean;
  disabled: boolean;
  onMove: (entryId: string, beforeEntryId: string | null) => Promise<unknown>;
  onRemove: (entryId: string, index: number) => void;
}) {
  if (!playlist.entries.length)
    return (
      <SavedEmpty>
        This list is empty. Use Update from Up next to fill it.
      </SavedEmpty>
    );
  return (
    <SortableList
      items={playlist.entries}
      nameOf={(entry) => entry.title}
      onMove={({ id: entryId, beforeId }) => onMove(entryId, beforeId)}
    >
      {(entries) => (
        <MediaList aria-label="List items">
          {entries.map((entry, index) => (
            <SortableItem
              key={entry.id}
              id={entry.id}
              disabled={!connected}
              render={
                <MediaRow
                  related={{
                    collection: entry.collection,
                    creator: entry.creator,
                  }}
                  title={entry.title}
                  meta={
                    !entry.endless && Predicate.isNotNullish(entry.duration)
                      ? formatRuntime(entry.duration)
                      : undefined
                  }
                  actions={
                    <>
                      <Button
                        variant="ghost"
                        aria-label={`Remove ${entry.title} from list`}
                        disabled={disabled}
                        onClick={() => onRemove(entry.id, index)}
                      >
                        Remove
                      </Button>
                      <SortableHandle />
                    </>
                  }
                />
              }
            />
          ))}
        </MediaList>
      )}
    </SortableList>
  );
}

const focusFirstMatch = (root: HTMLElement | null, selectors: string[]) =>
  requestAnimationFrame(() => {
    for (const selector of selectors) {
      const target = root?.querySelector<HTMLElement>(selector);
      if (target) {
        target.focus();
        return;
      }
    }
  });

const removedListSummary = ({
  id,
  name,
  revision,
  updatedAt,
  source,
  entries,
}: SavedPlaylist) => ({
  id,
  name,
  revision,
  updatedAt,
  source,
  entryCount: entries.length,
  totalDuration: null,
});

function PlaylistStatus({
  connected,
  loading,
  loadError,
  isGone,
  mutationError,
  onRetry,
}: {
  connected: boolean;
  loading: boolean;
  loadError: Error | null;
  isGone: boolean;
  mutationError: Error | null;
  onRetry: () => void;
}) {
  return (
    <>
      {connected && loading && <MediaRowsSkeleton />}
      {loadError && (
        <DidntLoad
          title={isGone ? "This list was deleted" : "This list didn't load"}
          error={isGone ? undefined : loadError}
          onRetry={isGone ? undefined : onRetry}
        />
      )}
      <Problem
        className="mb-4"
        what="Couldn't save this list."
        error={connected && mutationError}
      />
    </>
  );
}

export function PlaylistPage({
  id,
  onBack,
}: {
  id: string;
  onBack: () => void;
}) {
  const { credentials, available: canPlay } = useShell();
  const { state, connected, queue } = useSessionGate();
  const upNextCount = upcomingQueue(state).length;
  const removals = useRemovals(credentials);
  const queryClient = useQueryClient();
  const section = useRef<HTMLElement>(null);
  const detail = useQuery({
    ...playlistQuery(credentials, id),
    enabled: connected,
  });
  const isGone =
    detail.error instanceof ApiError && detail.error.status === 404;
  const playlist = isGone ? null : (detail.data?.playlist ?? null);
  const loading = connected && detail.isPending;
  const loadError = connected && !playlist ? detail.error : null;
  const mutation = useMutation({
    mutationFn: ({ path, body }: { path: string; body: unknown }) =>
      apiSend<{ playlist?: SavedPlaylist } | undefined>(
        credentials,
        path,
        body,
        "POST",
        30_000
      ),
    onSuccess: (result) => {
      if (result?.playlist)
        queryClient.setQueryData(
          playlistQuery(credentials, result.playlist.id).queryKey,
          {
            playlist: result.playlist,
          }
        );
    },
  });
  const pending = mutation.isPending;
  const disabled = !connected || pending;
  const write = (path: string, body: unknown) =>
    connected && !pending
      ? mutation.mutateAsync({ path, body }).catch(() => false as const)
      : Promise.resolve(false as const);
  const { play } = usePlayOn();
  const load = async (
    target: SavedPlaylist,
    mode: PlaylistLoadMode,
    on?: PlayOutput[]
  ) => {
    const send = (where?: PlayOutput[]) =>
      write(`${listPath(target.id)}/load${playOnQuery(where)}`, {
        revision: target.revision,
        mode,
      });
    await (mode === "play" ? play(send, on) : queue(send));
  };
  const deleteList = async (target: SavedPlaylist) => {
    onBack();
    await removals.fromSaved([
      { kind: "list", item: removedListSummary(target) },
    ]);
  };

  return (
    <section ref={section} aria-label="List">
      <PageHeader
        title={playlist?.name ?? "List"}
        back={{ label: "Lists", onClick: onBack }}
        actions={
          playlist && (
            <PlaylistHeaderActions
              playlist={playlist}
              disabled={disabled}
              canPlay={canPlay}
              upNextCount={upNextCount}
              onLoad={(mode, on) => void load(playlist, mode, on)}
              onReplace={() =>
                void write(listPath(playlist.id), {
                  revision: playlist.revision,
                  operation: "saveQueue",
                  scope: "upNext",
                })
              }
              onDelete={() => void deleteList(playlist)}
            />
          )
        }
      />
      <PlaylistStatus
        connected={connected}
        loading={loading}
        loadError={loadError}
        isGone={isGone}
        mutationError={mutation.error}
        onRetry={() => void detail.refetch()}
      />
      {playlist && (
        <PlaylistEntries
          playlist={playlist}
          connected={connected}
          disabled={disabled}
          onMove={(entryId, beforeEntryId) =>
            write(listPath(playlist.id), {
              revision: playlist.revision,
              operation: "move",
              entryId,
              beforeEntryId,
            })
          }
          onRemove={(entryId, index) =>
            void write(listPath(playlist.id), {
              revision: playlist.revision,
              operation: "remove",
              entryId,
            }).then((ok) => {
              if (ok)
                focusFirstMatch(section.current, [
                  `[aria-label="List items"] > li:nth-child(${Math.min(index + 1, playlist.entries.length - 1)}) button:not(:disabled)`,
                  "[data-back]",
                ]);
            })
          }
        />
      )}
      {playlist && (
        <PlaylistRenameForm
          playlist={playlist}
          disabled={disabled}
          onRename={(name) =>
            write(listPath(playlist.id), {
              revision: playlist.revision,
              operation: "rename",
              name,
            })
          }
        />
      )}
    </section>
  );
}
