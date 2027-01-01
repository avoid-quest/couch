import { Button, Input, Confirm } from "@avoid.quest/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";

import { apiFetch } from "@/api/client";
import { radioSourcesQuery } from "@/api/radio";
import { SettingsRowsSkeleton } from "@/components/LoadingMedia";
import { DidntLoad, Problem } from "@/components/Problem";
import { RowOptions } from "@/components/RowMenu";
import { SettingsRow, SettingsSection } from "@/components/SettingsRow";
import type {
  SourceCredentials,
  SourceSettingsProps,
} from "@/components/sourceTypes";
import { language } from "@/time-format";

import {
  avoidRadioPlaylistId,
  type RadioPlaylist,
} from "../../../../shared/radio";
import { Advanced } from "../Advanced";

const empty: SourceCredentials = { origin: "", token: "" };
const updated = (at: number | null) =>
  at
    ? `updated ${new Date(at).toLocaleString(language, { dateStyle: "medium", timeStyle: "short" })}`
    : "Not imported yet";

const playlistPath = ({ id }: RadioPlaylist) =>
  `playlists/${encodeURIComponent(id)}`;
const refreshPath = (playlist: RadioPlaylist) =>
  `${playlistPath(playlist)}/refresh`;

export function RadioSettings({
  credentials,
  connected,
  canManage,
}: SourceSettingsProps) {
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [guideUrl, setGuideUrl] = useState("");
  const [removing, setRemoving] = useState<RadioPlaylist | null>(null);
  const available = connected && canManage && !!credentials;
  const page = useQuery({
    ...radioSourcesQuery(credentials ?? empty),
    enabled: available,
  });
  const mutation = useMutation({
    mutationFn: async ({
      path,
      method,
      body,
    }: {
      path: string;
      method: string;
      body?: { name: string; url: string; guideUrl?: string | null };
    }) => {
      const response = await apiFetch(credentials!, `/api/radio/${path}`, {
        method,
        ...(body
          ? {
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(body),
            }
          : {}),
      });
      const result =
        response.status === 204
          ? null
          : ((await response.json()) as { playlist?: RadioPlaylist });
      if (result?.playlist?.error) throw new Error(result.playlist.error);
      return result?.playlist;
    },
    onSuccess: async (_, { body }) => {
      if (body) {
        setName("");
        setUrl("");
        setGuideUrl("");
      }
      await queryClient.invalidateQueries({ queryKey: ["radio"] });
    },
  });
  const canWrite = available && !mutation.isPending;
  const update = (
    path: string,
    method: string,
    body?: { name: string; url: string; guideUrl?: string | null }
  ) => {
    if (canWrite) mutation.mutate({ path, method, body });
  };
  const sources = page.data?.sources ?? [];
  const builtIn = sources.find((source) => source.id === avoidRadioPlaylistId);
  const problem = (path: string) =>
    mutation.variables?.path === path && (
      <Problem what="Couldn't save this list." error={mutation.error} />
    );

  function add(event: FormEvent) {
    event.preventDefault();
    update("playlists", "POST", {
      name: name.trim(),
      url: url.trim(),
      guideUrl: guideUrl.trim() || null,
    });
  }

  return (
    <div className="flex min-w-0 flex-col gap-8" data-radio-settings>
      <SettingsSection aria-label="Radio playlists">
        {available && page.isPending && <SettingsRowsSkeleton />}
        {page.data && (
          <SettingsRow
            data-avoid-radio
            label="avoid radio"
            description={
              <>
                {[
                  "Built in",
                  builtIn?.updatedAt &&
                    `${builtIn.stationCount} ${builtIn.stationCount === 1 ? "station" : "stations"}`,
                  builtIn?.updatedAt && updated(builtIn.updatedAt),
                ]
                  .filter(Boolean)
                  .join(", ")}
              </>
            }
            problem={
              problem("avoid?refresh=true") || (
                <Problem error={builtIn?.error} />
              )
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
        )}
        {sources
          .filter((source) => source.id !== avoidRadioPlaylistId)
          .map((source) => (
            <SettingsRow
              key={source.id}
              data-radio-source-id={source.id}
              label={source.name}
              description={
                <>
                  <span className="block break-all">{source.url}</span>
                  {(source.guideUrl || source.discoveredGuideUrl) && (
                    <span className="block break-all">
                      Guide: {source.guideUrl || source.discoveredGuideUrl}
                    </span>
                  )}
                  <span className="block">
                    {source.updatedAt
                      ? `${source.stationCount} ${source.stationCount === 1 ? "station" : "stations"}, ${updated(source.updatedAt)}`
                      : updated(null)}
                  </span>
                </>
              }
              problem={
                (mutation.error && problem(refreshPath(source))) ||
                (mutation.error && problem(playlistPath(source))) || (
                  <Problem
                    error={
                      source.error &&
                      `${source.error}${source.updatedAt ? " Showing the last stations." : ""}`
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
                title={source.name}
                disabled={!canWrite}
                actions={[{ label: "Remove", run: () => setRemoving(source) }]}
              />
            </SettingsRow>
          ))}
        {page.error && (
          <DidntLoad
            title="Your radio lists didn't load"
            error={page.error}
            onRetry={page.refetch}
          />
        )}
      </SettingsSection>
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
              onChange={(event) => setName(event.target.value)}
              placeholder="My stations"
              required
              value={name}
            />
          </SettingsRow>
          <SettingsRow
            label="Address of an M3U list"
            htmlFor="radio-source-url"
          >
            <Input
              className="w-full"
              disabled={!canWrite}
              id="radio-source-url"
              maxLength={4096}
              onChange={(event) => setUrl(event.target.value)}
              placeholder="https://example.com/playlist.m3u"
              required
              type="url"
              value={url}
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
                  onChange={(event) => setGuideUrl(event.target.value)}
                  placeholder="https://example.com/guide.xml"
                  type="url"
                  value={guideUrl}
                />
              </SettingsRow>
            </SettingsSection>
          </Advanced>
          <div>
            <Button
              type="submit"
              disabled={!canWrite || !name.trim() || !url.trim()}
            >
              {mutation.isPending && mutation.variables?.body
                ? "Adding…"
                : "Add"}
            </Button>
            {problem("playlists") && (
              <div className="pt-3">{problem("playlists")}</div>
            )}
          </div>
        </SettingsSection>
      </form>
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
