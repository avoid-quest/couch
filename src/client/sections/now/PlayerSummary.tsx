import type { CSSProperties, ReactNode, RefObject } from "react";
import { MonitorIcon, Music2 } from "lucide-react";
import { Button } from "@avoid.quest/ui";
import { MediaArtwork, useArtRatio } from "@/components/MediaArtwork";
import { RadioStationLine } from "@/components/RadioSchedule";
import { titleFit, titleLength } from "@/components/Stage";
import { useDetailNavigation } from "@/detail-navigation";
import { InfoText } from "./PlayerInfo";
import { PlayerStatus } from "./PlayerStatus";
import { usePlayerCopy } from "./usePlayerCopy";
import { usePlaying } from "./usePlaying";

/** What plays beside its artwork: the title, where it comes from, and what Info adds in place. */
export function PlayerSummary({
  info,
  infoRegion,
  children,
}: {
  info: boolean;
  infoRegion: RefObject<HTMLDivElement | null>;
  /** What one can do with it here. */
  children: ReactNode;
}) {
  const { current, player, show, title, artwork, separate, soundOnly } = usePlaying();
  const { context, detailHref, linkedTitle, stationTags } = usePlayerCopy();
  const detailNavigation = useDetailNavigation();
  // The artwork stands at its own shape (docs/design.md, Room).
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
        {/* Set whole in the display face, its size and width by its length, as the Stage's title. */}
        {title && (
          <h1
            data-length={titleLength(title)}
            style={titleFit(title)}
            className="display-title min-w-0 text-balance"
          >
            {linkedTitle}
          </h1>
        )}
        {/* Whose screen or sound it is: a share's name doesn't say. */}
        {current.liveSourceId && current.subtitle && (
          <p className="text-base text-muted-foreground [overflow-wrap:anywhere]">
            {current.subtitle}
          </p>
        )}
        {copyContext}
        {separateWindow && <p className="text-sm text-muted-foreground">In a separate window</p>}
        {children}
        <div
          ref={infoRegion}
          id="player-info"
          hidden={!info}
          className="grid gap-3 duration-200 motion-safe:animate-in motion-safe:fade-in-0"
        >
          {info && <InfoText />}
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
