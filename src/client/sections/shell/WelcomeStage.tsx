import { useNavigate } from "@tanstack/react-router";
import type { ReactNode } from "react";

import { shapeRatio } from "@/art-shape";
import { MediaArtwork, useArtRatio } from "@/components/MediaArtwork";
import { shareSign } from "@/components/share-sign";
import { coverAt } from "@/cover";
import { cn } from "@/lib/utils";
import { usePageLight } from "@/light";
import { useWhatPlays } from "@/sections/now/useWhatPlays";
import { useSessionGate } from "@/session/session-context";

import type { PlaybackSummary } from "../../../shared/protocol";
import { Onboarding } from "./Onboarding";
import { useShell } from "./shell-context";
export { usePlayHereToo } from "./play-here-too";

export function Artwork({
  className,
  ...artwork
}: ReturnType<typeof useWhatPlays>["artwork"] & { className: string }) {
  const [ref, ratio] = useArtRatio(
    artwork.thumbnail,
    shapeRatio.square,
    artwork.images
  );
  return (
    <div
      ref={ref}
      style={{
        aspectRatio: ratio,
        width: `calc(var(--art-height) * ${ratio})`,
      }}
      className={cn("shrink-0 overflow-hidden", className)}
    >
      <MediaArtwork {...artwork} priority className="aspect-auto size-full" />
    </div>
  );
}

export function useShownItem(playback: PlaybackSummary | null | undefined) {
  const { state } = useSessionGate();
  const { current } = useShell();
  const { title, artwork, station } = useWhatPlays();
  if (playback && playback.id === state?.playback && current)
    return {
      title,
      artwork,
      from: station?.title ?? current.creator?.title ?? current.subtitle,
    };
  const name = playback?.title ?? "";
  const share = state?.liveSources?.find(
    (source) => source.id === playback?.liveSourceId
  );
  return {
    title: name,
    artwork: {
      thumbnail: playback?.thumbnail,
      images: undefined,
      title: name,
      sign: share && shareSign(share),
    },
  };
}

export function WelcomeStage({
  playback,
  title,
  description,
  small = false,
  children,
}: {
  playback?: PlaybackSummary | null;
  title: string;
  description?: ReactNode;
  small?: boolean;
  children: ReactNode;
}) {
  const { artwork } = useShownItem(playback);
  usePageLight(coverAt(artwork.thumbnail, artwork.images, 16));
  const picture = playback ? (
    <Artwork
      {...artwork}
      // oxlint-disable-next-line shadcn/no-arbitrary-values -- On a phone it leaves the buttons below it in sight, and beside the words it may be higher.
      className="max-w-full rounded-lg shadow-(--object-shadow) [--art-height:42svh] lg:[--art-height:56svh]"
    />
  ) : undefined;
  return (
    <Onboarding
      data-page="Welcome"
      title={title}
      description={description}
      object={picture}
      objectBeside
    >
      {picture && !small && <div className="lg:hidden">{picture}</div>}
      {children}
    </Onboarding>
  );
}

export const useLeave = () => {
  const navigate = useNavigate();
  return () => void navigate({ to: "/", replace: true });
};
