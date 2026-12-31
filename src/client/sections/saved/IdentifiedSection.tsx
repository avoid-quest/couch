import { useQuery } from "@tanstack/react-query";
import { DidntLoad } from "@/components/Problem";
import type { ApiCredentials } from "@/api/client";
import { identifiedSongsQuery } from "@/api/identified-songs";
import { IdentifiedSongItem } from "@/components/IdentifiedSongItem";
import { useShell } from "@/sections/shell/shell-context";
import { SavedEmpty, SavedStatus } from "./SavedStatus";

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
  const text = search.trim().toLocaleLowerCase();
  const items = all.filter(({ track, heardIn }) =>
    [track?.title, track?.artist, heardIn.title].join(" ").toLocaleLowerCase().includes(text),
  );
  return (
    <section aria-label="Identified songs">
      <SavedStatus connected={connected} loading={connected && isPending} />
      {connected && error && (
        <DidntLoad title="Your identified songs didn't load" error={error} onRetry={refetch} />
      )}
      {connected && !isPending && !error && !items.length && (
        <SavedEmpty title={text ? `Nothing found for “${search}”` : "No identified songs yet"}>
          Choose Identify song while something plays, and its name waits here.
        </SavedEmpty>
      )}
      {!!items.length && (
        <ul className="grid list-none p-0">
          {items.map((entry) => (
            <li key={entry.id} className="border-b border-border/60 py-4 first:pt-0">
              <IdentifiedSongItem
                entry={entry}
                history
                onPlayFrom={
                  entry.heardIn.mediaId && available
                    ? (position) =>
                        void playHistory(
                          {
                            mediaId: entry.heardIn.mediaId!,
                            playable: true,
                            title: entry.heardIn.title,
                          },
                          { position },
                        )
                    : undefined
                }
              />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
