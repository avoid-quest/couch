import { useCallback, useEffect, useRef, useState } from "react";
import { DidntLoad } from "@/components/Problem";
import { MediaRowsSkeleton } from "@/components/LoadingMedia";
import { playbackCapabilities } from "@/components/PlaybackTransport";
import { providerCollectionCursor } from "@/collection-pagination";
import { HitList } from "@/sections/find/Hits";
import { pressPlays } from "@/sections/find/search-hits";
import {
  SearchOnlineResults,
  type SearchHit,
  type SearchResultSummary,
} from "@/sections/find/SearchOnlineResults";
import { useShell } from "@/sections/shell/shell-context";
import { useSessionGate } from "@/session/session-context";
import type { MediaCollection } from "../../../shared/media";
import type { Action } from "../../../shared/protocol";
import { providerForUrl } from "../../../shared/providers";
import { usePlaying } from "./usePlaying";

const trackNumber = (hit: SearchHit) => (hit.context?.index ?? 0) + 1;

/** The songs of the album what plays is on, each a press away, with what plays among them. */
export function AlbumSongs({ album }: { album: MediaCollection }) {
  const { openProvider } = useShell();
  const { videoQualityPreference } = useSessionGate();
  const { credentials, connected, available, run, state, player, current } = usePlaying();
  const { canTogglePaused, playing } = playbackCapabilities(state, connected);
  const playback = state?.playback;
  // A song goes where the album plays, unless Play on names another place.
  const inPlayer = useCallback(
    (action: Action) =>
      run(
        action.type === "enqueueProvider" && !action.outputs && playback
          ? { ...action, playbackId: playback }
          : action,
      ),
    [run, playback],
  );
  const [summary, setSummary] = useState<SearchResultSummary>();
  const report = useCallback((_: string, summary: SearchResultSummary) => setSummary(summary), []);
  const list = useRef<HTMLDivElement>(null);
  const provider = providerForUrl(album.url);
  const playsNow = current?.source.replace(/^web:/, "");
  const hits = (summary?.hits ?? []).map(pressPlays).map((hit) => {
    const playbackId = player?.playbackId;
    // Pressed again, what plays pauses rather than starting over.
    if (hit.url !== playsNow || !playbackId || !canTogglePaused) return hit;
    const primary = {
      label: playing ? "Pause" : "Play",
      run: () => void run({ type: "pause", playbackId, paused: playing }),
    };
    return { ...hit, primary };
  });
  const at = hits.find((hit) => hit.url === playsNow)?.id;
  useEffect(() => {
    if (!at) return;
    list.current
      ?.querySelector(`[data-hit-id="${CSS.escape(at)}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [at]);
  if (!provider) return null;
  return (
    <div ref={list} data-player-list className="min-w-0">
      <SearchOnlineResults
        provider={provider}
        query=""
        url={album.url}
        cursor={providerCollectionCursor(provider, album)}
        paged
        onResults={report}
        onOpenCollection={openProvider}
        origin={credentials.origin}
        token={credentials.token}
        connected={connected}
        canPlay={available}
        active={false}
        onCommand={inPlayer}
        quality={videoQualityPreference.quality}
        onEnqueued={() => {}}
      />
      {summary?.loading && !hits.length && <MediaRowsSkeleton compact count={6} />}
      {summary?.error && (
        <DidntLoad
          title={`${album.title} didn't load`}
          error={summary.errorMessage}
          onRetry={summary.retry}
        />
      )}
      <HitList compact hits={hits} label={album.title} showSource={false} numberOf={trackNumber} />
    </div>
  );
}
