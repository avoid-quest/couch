import { useQuery } from "@tanstack/react-query";

import type { ApiCredentials } from "@/api/client";
import { identifiedSongsQuery } from "@/api/identified-songs";
import { IdentifiedSongItem } from "@/components/IdentifiedSongItem";
import { MediaRowsSkeleton } from "@/components/LoadingMedia";
import { DidntLoad } from "@/components/Problem";
import { useShell } from "@/sections/shell/shell-context";

import { hasWords } from "./kept";
import { SavedEmpty } from "./SavedStatus";

export function IdentifiedSection({
  credentials,
  connected,
  search,
}: {
  credentials: ApiCredentials;
  connected: boolean;
  search: string;
}) {
  const { data, error, isPending, refetch } = useQuery({
    ...identifiedSongsQuery(credentials),
    enabled: connected,
  });
  const { available, playHistory } = useShell();
  const all = connected ? (data?.items ?? []) : [];
  const items = all.filter(({ track, heardIn }) =>
    hasWords([track?.title, track?.artist, heardIn.title].join(" "), search)
  );
  return (
    <section aria-label="Identified songs">
      {connected && isPending && <MediaRowsSkeleton />}
      {connected && error && (
        <DidntLoad
          title="Your identified songs didn't load"
          error={error}
          onRetry={refetch}
        />
      )}
      {connected && !isPending && !error && !items.length && (
        <SavedEmpty
          title={
            search.trim()
              ? `Nothing found for “${search}”`
              : "No identified songs yet"
          }
        >
          Choose Identify song while something plays, and its name waits here.
        </SavedEmpty>
      )}
      {!!items.length && (
        <ul className="grid list-none p-0">
          {items.map((entry) => {
            const { mediaId } = entry.heardIn;
            return (
              <li
                key={entry.id}
                className="border-border/60 border-b py-4 first:pt-0"
              >
                <IdentifiedSongItem
                  entry={entry}
                  history
                  onPlayFrom={
                    mediaId && available
                      ? (position) =>
                          void playHistory(
                            {
                              mediaId,
                              playable: true,
                            },
                            { position }
                          )
                      : undefined
                  }
                />
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
