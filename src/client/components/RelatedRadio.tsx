import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { radioStationQuery } from "@/api/radio";
import { MediaRowsSkeleton } from "@/components/LoadingMedia";
import { radioBrowseLocation } from "@/radio-navigation";
import { HitList, SourcesUnanswered } from "@/sections/find/Hits";
import { useRadioList } from "@/sections/find/SearchRadioResults";
import { useShell } from "@/sections/shell/shell-context";
import { useSessionGate } from "@/session/session-context";

import { avoidRadioPlaylistId, type RadioStation } from "../../shared/radio";

function RadioItems({ station }: { station?: RadioStation }) {
  const { connected } = useSessionGate();
  const source =
    station?.sourceId === avoidRadioPlaylistId
      ? "avoid radio"
      : station?.sourceId
        ? "Radio playlists"
        : "Radio directory";
  const summary = useRadioList(source);
  const hits = (summary.hits ?? []).filter(
    (hit) => !station || hit.id !== `${source}:${station.id}`
  );
  return (
    <section
      aria-label="More stations"
      hidden={connected && !summary.loading && !summary.error && !hits.length}
      className="mt-10 min-w-0 space-y-4"
    >
      <h2 className="text-heading font-semibold">
        <Link
          data-text-link
          to={radioBrowseLocation(source)}
          className="hover:text-foreground inline-flex min-h-8 items-center hover:underline"
        >
          More stations
        </Link>
      </h2>
      {!connected && (
        <output className="text-muted-foreground block text-sm">
          Connect to Couch to load stations.
        </output>
      )}
      {summary.loading && !hits.length && <MediaRowsSkeleton count={4} />}
      <HitList
        showSource={false}
        hits={hits.slice(0, 4)}
        label="More stations"
      />
      <SourcesUnanswered summaries={[[source, summary]]} />
    </section>
  );
}

export function RelatedRadio({
  stationId,
  station: known,
}: {
  stationId?: string;
  station?: RadioStation;
}) {
  const { credentials } = useShell();
  const { connected } = useSessionGate();
  const query = useQuery({
    ...radioStationQuery(credentials, stationId ?? ""),
    enabled: connected && !!stationId && !known,
  });
  const station = known ?? query.data;
  if (stationId && !station && query.isPending && connected)
    return <MediaRowsSkeleton count={4} />;
  return (
    <RadioItems key={station?.sourceId ?? "directory"} station={station} />
  );
}
