import type { CSSProperties, RefObject } from "react";
import { MonitorIcon, Music2 } from "lucide-react";
import { Button } from "@avoid.quest/ui";
import { MediaArtwork, useArtRatio } from "@/components/MediaArtwork";
import { RadioStationLine } from "@/components/RadioSchedule";
import { useDetailNavigation } from "@/detail-navigation";
import { InfoText } from "./PlayerInfo";
import { BigTitle } from "@/components/BigPicture";
import type { IdentifiedSong } from "../../../shared/identified-song";
import type { RadioGuide } from "../../../shared/radio";
import { IdentifiedHere, LaterToday } from "./StationDay";
import { PlayerStatus } from "./PlayerStatus";
import { usePlayerCopy } from "./usePlayerCopy";
import { usePlaying } from "./usePlaying";

/** What plays beside its artwork: the title, where it comes from, and what Info adds in place. */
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
  const { current, player, show, title, artwork, separate, soundOnly, byline } = usePlaying();
  const { context, detailHref, linkedTitle, stationTags } = usePlayerCopy();
  const detailNavigation = useDetailNavigation();
  // The artwork stands at its own shape.
  const [artFrame, artRatio] = useArtRatio(artwork.thumbnail, 1);
  if (!current) return null;
  // Without artwork: what a device shares, a sound, or a picture that shows somewhere else.
  const Sign = artwork.sign ?? (soundOnly ? Music2 : MonitorIcon);
  const separateWindow = separate && ["playing", "paused"].includes(player?.status ?? "");
  const nowPlaying =
    player?.nowPlaying &&
    [player.nowPlaying.artist, player.nowPlaying.title].filter(Boolean).join(" — ");
  // A station's tags wait for Info; its link stays the same element either way, so focus on it survives Info.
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
      <div ref={artFrame} data-player-art aria-hidden="true" className="player-art">
        {artwork.thumbnail ? (
          <MediaArtwork priority {...artwork} />
        ) : (
          <Sign className="size-12 text-muted-foreground" />
        )}
      </div>
      {/* The media title leads, then where it comes from; Info adds the rest under them in place. Then what's wrong, if anything. */}
      <div data-player-audio-copy className="grid min-w-0 gap-3 [&_[data-media-context]]:text-base">
        {title && <BigTitle title={title}>{linkedTitle}</BigTitle>}
        {byline && (
          <p className="text-base text-muted-foreground [overflow-wrap:anywhere]">{byline}</p>
        )}
        {copyContext}
        {separateWindow && <p className="text-sm text-muted-foreground">In a separate window</p>}
        <div
          ref={infoRegion}
          id="player-info"
          hidden={!info}
          className="grid gap-3 duration-200 motion-safe:animate-in motion-safe:fade-in-0"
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
          <p role="status" className="text-sm text-pretty text-muted-foreground">
            {nowPlaying}
          </p>
        )}
        <PlayerStatus />
      </div>
    </div>
  );
}
