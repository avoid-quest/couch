import type { ReactNode } from "react";
import { useNavigate } from "@tanstack/react-router";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { roomStyle, useArtworkLight } from "@/components/AmbientLight";
import { MediaArtwork, useArtRatio } from "@/components/MediaArtwork";
import { shapeRatio } from "@/components/Stage";
import { coverAt } from "@/cover";
import { offline } from "@/copy";
import { cn } from "@/lib/utils";
import { useWhatPlays } from "@/sections/now/useWhatPlays";
import { deviceId } from "@/session/device-id";
import { playOnToo } from "@/session/first-minute";
import { useSessionGate } from "@/session/session-context";
import type { PlaybackSummary } from "../../../shared/protocol";
import { Onboarding } from "./Onboarding";
import { StatusLine } from "./StatusLine";
import { useShell } from "./shell-context";

/** The page's one layout: what plays stands at the right, or under the title on a narrow screen, and lights the room. */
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
  /** The page shows its own small picture on a narrow screen. */
  small?: boolean;
  children: ReactNode;
}) {
  const { state, connected, error } = useSessionGate();
  const { artwork } = useShownItem(playback);
  const light = useArtworkLight(coverAt(artwork.thumbnail, artwork.images, 16));
  const picture = playback ? (
    <Artwork
      {...artwork}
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
      style={roomStyle(light)}
    >
      {/* The page stands without the header, which says both elsewhere. */}
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {state && !connected && <StatusLine busy>{offline(state.installationName)}</StatusLine>}
      {picture && !small && <div className="lg:hidden">{picture}</div>}
      {children}
    </Onboarding>
  );
}

/** The picture whole, at its own shape, as high as `--art-height` unless its place is too narrow. */
export function Artwork({
  className,
  ...artwork
}: ReturnType<typeof useWhatPlays>["artwork"] & { className: string }) {
  const [ref, ratio] = useArtRatio(artwork.thumbnail, shapeRatio.square, artwork.images);
  return (
    <div
      ref={ref}
      style={{ aspectRatio: ratio, width: `calc(var(--art-height) * ${ratio})` }}
      className={cn("shrink-0 overflow-hidden", className)}
    >
      <MediaArtwork {...artwork} priority className="aspect-auto size-full" />
    </div>
  );
}

/** What a Playback plays, as the bar names it where this window looks at it: another one tells only its item. */
export function useShownItem(playback: PlaybackSummary | null | undefined) {
  const { state } = useSessionGate();
  const { current } = useShell();
  const { title, artwork, station } = useWhatPlays();
  if (playback && playback.id === state?.playback && current)
    return { title, artwork, from: station?.title ?? current.creator?.title ?? current.subtitle };
  const name = playback?.title ?? "";
  return {
    title: name,
    artwork: { thumbnail: playback?.thumbnail, images: undefined, title: name },
  };
}

/** Home, in this page's place: Back from there leaves Couch rather than return here. */
export const useLeave = () => {
  const navigate = useNavigate();
  return () => void navigate({ to: "/", replace: true });
};

/** Puts this device into a Playback, heard: one muted before is unmuted. */
export const usePlayHereToo = () => {
  const { state, run } = useSessionGate();
  return async (playback: PlaybackSummary) => {
    const device = state?.devices?.find((item) => item.id === deviceId());
    if (!device || !(await run(playOnToo(device, playback)))) return;
    if (device.muted) await run({ type: "mute", deviceId: device.id, muted: false });
  };
};
