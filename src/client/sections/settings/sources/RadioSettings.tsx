import { Button, Input, Confirm } from "@avoid.quest/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type SubmitEvent } from "react";

import { apiSend, unpaired } from "@/api/client";
import { radioSourcesQuery } from "@/api/radio";
import { SettingsRowsSkeleton } from "@/components/LoadingMedia";
import { DidntLoad, Problem } from "@/components/Problem";
import { RowOptions } from "@/components/RowMenu";
import { SettingsRow, SettingsSection } from "@/components/SettingsRow";
import type { SourceSettingsProps } from "@/components/sourceTypes";
import { language } from "@/time-format";

import {
  avoidRadioPlaylistId,
  type RadioPlaylist,
} from "../../../../shared/radio";
import { Advanced } from "../Advanced";

const updated = (at: number | null) =>
  at
    ? `updated ${new Date(at).toLocaleString(language, { dateStyle: "medium", timeStyle: "short" })}`
    : "Not imported yet";

const playlistPath = ({ id }: RadioPlaylist) =>
  `playlists/${encodeURIComponent(id)}`;
const refreshPath = (playlist: RadioPlaylist) =>
  `${playlistPath(playlist)}/refresh`;

const stationsIn = ({ stationCount }: RadioPlaylist) =>
  `${stationCount} ${stationCount === 1 ? "station" : "stations"}`;

type NewList = { name: string; url: string; guideUrl?: string | null };
type Change = { path: string; method: string; body?: NewList };
const emptyList = { name: "", url: "", guideUrl: "" };

function useRadioLists({
  credentials,
  connected,
  canManage,
}: SourceSettingsProps) {
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState(emptyList);
  const isAvailable = connected && canManage && !!credentials;
  const api = credentials ?? unpaired;
  const page = useQuery({ ...radioSourcesQuery(api), enabled: isAvailable });
  const mutation = useMutation({
    mutationFn: async ({ path, method, body }: Change) => {
      const result = await apiSend<{ playlist?: RadioPlaylist } | undefined>(
        api,
        `/api/radio/${path}`,
        body,
        method
      );
      if (result?.playlist?.error) throw new Error(result.playlist.error);
      return result?.playlist;
    },
    onSuccess: async (_, { body }) => {
      if (body) setDraft(emptyList);
      await queryClient.invalidateQueries({ queryKey: ["radio"] });
    },
  });
  const canWrite = isAvailable && !mutation.isPending;
  return {
    page,
    isAvailable,
    canWrite,
    draft,
    setDraft,
    isAdding: mutation.isPending && !!mutation.variables.body,
    update: (path: string, method: string, body?: NewList) => {
      if (canWrite) mutation.mutate({ path, method, body });
    },
    hasFailed: mutation.isError,
    problem: (path: string) =>
      mutation.variables?.path === path && (
        <Problem what="Couldn't save this list." error={mutation.error} />
      ),
  };
}
type Lists = ReturnType<typeof useRadioLists>;

function BuiltInRow({
  builtIn,
  lists: { canWrite, update, problem },
}: {
  builtIn?: RadioPlaylist;
  lists: Lists;
}) {
  const facts = builtIn?.updatedAt
    ? [stationsIn(builtIn), updated(builtIn.updatedAt)]
    : [];
  return (
    <SettingsRow
      data-avoid-radio
      label="avoid radio"
      description={["Built in", ...facts].join(", ")}
      problem={
        problem("avoid?refresh=true") || <Problem error={builtIn?.error} />
      }
    >
      <Button
        variant="secondary"
        disabled={!canWrite}
        onClick={() => update("avoid?refresh=true", "GET")}
      >
        Update stations
      </Button>
    </SettingsRow>
  );
}

function ListRow({
  source,
  lists: { canWrite, update, hasFailed, problem },
  onRemove,
}: {
  source: RadioPlaylist;
  lists: Lists;
  onRemove: () => void;
}) {
  const { id, name, url, error, updatedAt } = source;
  const guide = source.guideUrl || source.discoveredGuideUrl;
  return (
    <SettingsRow
      data-radio-source-id={id}
      label={name}
      description={
        <>
          <span className="block break-all">{url}</span>
          {guide && <span className="block break-all">Guide: {guide}</span>}
          <span className="block">
            {updatedAt ? `${stationsIn(source)}, ` : ""}
            {updated(updatedAt)}
          </span>
        </>
      }
      problem={
        (hasFailed &&
          (problem(refreshPath(source)) || problem(playlistPath(source)))) || (
          <Problem
            error={
              error &&
              `${error}${updatedAt ? " Showing the last stations." : ""}`
            }
          />
        )
      }
    >
      <Button
        variant="secondary"
        disabled={!canWrite}
        onClick={() => update(refreshPath(source), "POST")}
      >
        Update stations
      </Button>
      <RowOptions
        title={name}
        disabled={!canWrite}
        actions={[{ label: "Remove", run: onRemove }]}
      />
    </SettingsRow>
  );
}

function AddList({
  lists: { canWrite, draft, setDraft, isAdding, update, problem },
}: {
  lists: Lists;
}) {
  const name = draft.name.trim();
  const url = draft.url.trim();
  const notAdded = problem("playlists");
  const write = (change: Partial<typeof emptyList>) =>
    setDraft((before) => ({ ...before, ...change }));
  const add = (event: SubmitEvent) => {
    event.preventDefault();
    const guideUrl = draft.guideUrl.trim() || null;
    update("playlists", "POST", { name, url, guideUrl });
  };
  return (
    <form onSubmit={add}>
      <SettingsSection
        title="Add a list"
        description="Adding one again updates it."
      >
        <SettingsRow label="Name" htmlFor="radio-source-name">
          <Input
            className="w-full"
            disabled={!canWrite}
            id="radio-source-name"
            maxLength={200}
            onChange={(event) => write({ name: event.target.value })}
            placeholder="My stations"
            required
            value={draft.name}
          />
        </SettingsRow>
        <SettingsRow label="Address of an M3U list" htmlFor="radio-source-url">
          <Input
            className="w-full"
            disabled={!canWrite}
            id="radio-source-url"
            maxLength={4096}
            onChange={(event) => write({ url: event.target.value })}
            placeholder="https://example.com/playlist.m3u"
            required
            type="url"
            value={draft.url}
          />
        </SettingsRow>
        <Advanced>
          <SettingsSection>
            <SettingsRow
              label="Address of its guide"
              htmlFor="radio-guide-url"
              description="Without one, the guide the list names is used."
            >
              <Input
                className="w-full"
                disabled={!canWrite}
                id="radio-guide-url"
                maxLength={4096}
                onChange={(event) => write({ guideUrl: event.target.value })}
                placeholder="https://example.com/guide.xml"
                type="url"
                value={draft.guideUrl}
              />
            </SettingsRow>
          </SettingsSection>
        </Advanced>
        <div>
          <Button type="submit" disabled={!canWrite || !name || !url}>
            {isAdding ? "Adding…" : "Add"}
          </Button>
          {notAdded && <div className="pt-3">{notAdded}</div>}
        </div>
      </SettingsSection>
    </form>
  );
}

const isBuiltIn = ({ id }: RadioPlaylist) => id === avoidRadioPlaylistId;

export function RadioSettings(props: SourceSettingsProps) {
  const lists = useRadioLists(props);
  const { page, isAvailable, update } = lists;
  const [removing, setRemoving] = useState<RadioPlaylist | null>(null);
  const sources = page.data?.sources ?? [];
  return (
    <div className="flex min-w-0 flex-col gap-8" data-radio-settings>
      <SettingsSection aria-label="Radio playlists">
        {isAvailable && page.isPending && <SettingsRowsSkeleton />}
        {page.data && (
          <BuiltInRow builtIn={sources.find(isBuiltIn)} lists={lists} />
        )}
        {sources
          .filter((source) => !isBuiltIn(source))
          .map((source) => (
            <ListRow
              key={source.id}
              source={source}
              lists={lists}
              onRemove={() => setRemoving(source)}
            />
          ))}
        {page.error && (
          <DidntLoad
            title="Your radio lists didn't load"
            error={page.error}
            onRetry={page.refetch}
          />
        )}
      </SettingsSection>
      <AddList lists={lists} />
      <Confirm
        data-tv-local-only
        open={!!removing}
        title={`Remove ${removing?.name}?`}
        description="Saved stations stay."
        verb="Remove"
        destructive
        onCancel={() => setRemoving(null)}
        onConfirm={() => {
          setRemoving(null);
          if (removing) update(playlistPath(removing), "DELETE");
        }}
      />
    </div>
  );
}
