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
}: {
  credentials: ApiCredentials;
  connected: boolean;
}) {
  const { data, error, isPending, refetch } = useQuery({
    ...identifiedSongsQuery(credentials),
    enabled: connected,
  });
  const { available, playHistory } = useShell();
  const items = connected ? (data?.items ?? []) : [];
  return (
    <section aria-label="Identified songs">
      <SavedStatus connected={connected} loading={connected && isPending} />
      {connected && error && (
        <DidntLoad title="Your identified songs didn't load" error={error} onRetry={refetch} />
      )}
      {connected && !isPending && !error && !items.length && (
        <SavedEmpty title="No identified songs yet">
          Choose Identify song while something plays. Completed lookups appear here automatically.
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
