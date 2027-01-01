import { Button } from "@avoid.quest/ui";
import { MonitorIcon, Music2 } from "lucide-react";
import type { CSSProperties, RefObject } from "react";

import { BigTitle } from "@/components/BigPicture";
import { MediaArtwork, useArtRatio } from "@/components/MediaArtwork";
import { RadioStationLine } from "@/components/RadioSchedule";
import { useDetailNavigation } from "@/detail-navigation";

import type { IdentifiedSong } from "../../../shared/identified-song";
import type { RadioGuide } from "../../../shared/radio";
import { InfoText } from "./PlayerInfo";
import { PlayerStatus } from "./PlayerStatus";
import { IdentifiedHere, LaterToday } from "./StationDay";
import { usePlayerCopy } from "./usePlayerCopy";
import { usePlaying } from "./usePlaying";

export function PlayerSummary({
  info,
  infoRegion,
  songs,
  guide,
}: {
  songs: IdentifiedSong[];
  guide?: RadioGuide;
  info: boolean;
  infoRegion: RefObject<HTMLDivElement | null>;
}) {
  const { current, player, show, title, artwork, separate, soundOnly, byline } =
    usePlaying();
  const { context, detailHref, linkedTitle, stationTags } = usePlayerCopy();
  const detailNavigation = useDetailNavigation();
  const [artFrame, artRatio] = useArtRatio(artwork.thumbnail, 1);
  if (!current) return null;
  const Sign = artwork.sign ?? (soundOnly ? Music2 : MonitorIcon);
  const separateWindow =
    separate && ["playing", "paused"].includes(player?.status ?? "");
  const nowPlaying =
    player?.nowPlaying &&
    [player.nowPlaying.artist, player.nowPlaying.title]
      .filter(Boolean)
      .join(" — ");
  const copyContext =
    show && stationTags.length ? (
      <RadioStationLine station={context} tags={info ? stationTags : []} />
    ) : (
      context
    );
  return (
    <div
      data-player-summary
      className="player-summary"
      style={{ "--art-ratio": artRatio } as CSSProperties}
    >
      <div
        ref={artFrame}
        data-player-art
        aria-hidden="true"
        className="player-art"
      >
        {artwork.thumbnail ? (
          <MediaArtwork priority {...artwork} />
        ) : (
          <Sign className="text-muted-foreground size-12" />
        )}
      </div>
      <div
        data-player-audio-copy
        className="grid min-w-0 gap-3 [&_[data-media-context]]:text-base"
      >
        {title && <BigTitle title={title}>{linkedTitle}</BigTitle>}
        {byline && (
          <p className="text-muted-foreground text-base [overflow-wrap:anywhere]">
            {byline}
          </p>
        )}
        {copyContext}
        {separateWindow && (
          <p className="text-muted-foreground text-sm">In a separate window</p>
        )}
        <div
          ref={infoRegion}
          id="player-info"
          hidden={!info}
          className="motion-safe:animate-in motion-safe:fade-in-0 grid gap-3 duration-200"
        >
          {info && <InfoText />}
          {info && songs.length > 0 && <IdentifiedHere songs={songs} />}
          {info && guide && <LaterToday guide={guide} />}
          {info && detailHref && (
            <Button
              variant="secondary"
              className="justify-self-start"
              onClick={() => detailNavigation.open(detailHref)}
            >
              Details
            </Button>
          )}
        </div>
        {nowPlaying && (
          <p
            role="status"
            className="text-muted-foreground text-sm text-pretty"
          >
            {nowPlaying}
          </p>
        )}
        <PlayerStatus />
      </div>
    </div>
  );
}
