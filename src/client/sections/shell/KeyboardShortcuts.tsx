import { lazyPart } from "@avoid.quest/ui";
import { usePictureKey, useVideoPlayer } from "@avoid.quest/ui/video";
import { useState, type RefObject } from "react";

import { LoadBoundary } from "@/components/LoadBoundary";
import { muted, playbackCapabilities } from "@/components/PlaybackTransport";
import { hasUpNext } from "@/sections/now/UpNextButton";
import { deviceId } from "@/session/device-id";
import { livePlayback } from "@/session/playback-controls";
import { isTvPresentation } from "@/session/presentation";
import { useSessionGate } from "@/session/session-context";
import { failed } from "@/toasts";
import { useCouchHotkeys } from "@/useCouchHotkeys";

import { useShell } from "./shell-context";

const KeyboardShortcutsDialog = lazyPart(
  () => import("./KeyboardShortcutsDialog")
);

const digits = ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9"] as const;

// oxlint-disable-next-line complexity -- A plain list: each key, when it counts and what it does.
export function KeyboardShortcuts({
  open,
  onOpenChange,
  openerRef,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  openerRef: RefObject<HTMLElement | null>;
}) {
  const [mounted, setMounted] = useState(open);
  if (open && !mounted) setMounted(true);
  const shell = useShell();
  const { state, connected, run } = useSessionGate();
  const store = useVideoPlayer();
  const pressOnPicture = usePictureKey();
  const player = state?.player;
  const { current, section } = shell;
  const {
    available,
    audioReady,
    nextReady,
    hasNext,
    transportReady,
    seekable,
    canTogglePaused,
    programme,
  } = playbackCapabilities(state, connected);
  const live = livePlayback(state);
  const seek = transportReady && seekable && !live;
  const seekBy = (seconds: number) =>
    store.state.seek(store.state.currentTime + seconds);
  const toggle = () =>
    store.state.paused ? store.state.play() : store.state.pause();
  const onPicture = (key: string, elsewhere: () => unknown) => () => {
    if (section !== "Now" || live || !pressOnPicture(key)) void elsewhere();
  };
  const own = live
    ? state?.devices?.find((device) => device.id === deviceId())
    : undefined;
  const canVolume = live ? connected && !!own?.online : available && audioReady;
  const liveArrows = section === "Now" && live && canVolume;
  const liveVolume = (delta: number) =>
    void run({
      type: "volume",
      deviceId: deviceId(),
      volume: Math.max(0, Math.min(100, (own?.volume ?? 0) + delta)),
    });
  useCouchHotkeys([
    {
      hotkey: "K",
      enabled: canTogglePaused && !live,
      action: onPicture("k", toggle),
    },
    {
      hotkey: "Space",
      enabled:
        canTogglePaused && !live && !(section === "Now" && isTvPresentation()),
      backgroundOnly: true,
      action: onPicture(" ", toggle),
    },
    { hotkey: "J", enabled: seek, action: onPicture("j", () => seekBy(-10)) },
    { hotkey: "L", enabled: seek, action: onPicture("l", () => seekBy(10)) },
    {
      hotkey: "ArrowUp",
      enabled: liveArrows,
      backgroundOnly: true,
      action: () => liveVolume(5),
    },
    {
      hotkey: "ArrowDown",
      enabled: liveArrows,
      backgroundOnly: true,
      action: () => liveVolume(-5),
    },
    {
      hotkey: "M",
      enabled: canVolume,
      action: onPicture(
        "m",
        () =>
          void run(
            live
              ? { type: "mute", deviceId: deviceId(), muted: !own?.muted }
              : { type: "mute", muted: !muted(state) }
          )
      ),
    },
    {
      hotkey: "C",
      enabled:
        programme &&
        transportReady &&
        !live &&
        !!player?.tracks?.some((track) => track.kind === "subtitle"),
      action: onPicture("c", () => store.state.toggleSubtitles()),
    },
    ...digits.map((hotkey, digit) => ({
      hotkey,
      enabled: seek,
      action: onPicture(hotkey, () => {
        if (store.state.duration > 0)
          void store.state.seek((store.state.duration * digit) / 10);
      }),
    })),
    {
      hotkey: "Shift+N",
      enabled: nextReady && hasNext,
      action: () => {
        if (player?.playbackId)
          void run({ type: "next", playbackId: player.playbackId });
      },
    },
    { hotkey: "H", action: () => shell.changeSection("Home") },
    { hotkey: "S", action: () => shell.changeSection("Saved") },
    { hotkey: "/", action: shell.focusSearch },
    { hotkey: ",", action: () => shell.changeSection("Settings") },
    { hotkey: "P", enabled: !!current, action: () => shell.openPlayer() },
    {
      hotkey: "Q",
      enabled: hasUpNext(state),
      action: () => shell.openPlayer("queue"),
    },
    {
      hotkey: "?",
      action: () => {
        openerRef.current =
          document.activeElement instanceof HTMLElement
            ? document.activeElement
            : null;
        onOpenChange(true);
      },
    },
  ]);
  if (!mounted) return null;
  return (
    <LoadBoundary
      title="Keyboard shortcuts didn't load"
      onError={(error) => {
        setMounted(false);
        onOpenChange(false);
        failed("Keyboard shortcuts didn't load", error, {
          retry: () => {
            setMounted(true);
            onOpenChange(true);
          },
        });
      }}
    >
      <KeyboardShortcutsDialog
        open={open}
        onOpenChange={onOpenChange}
        openerRef={openerRef}
      />
    </LoadBoundary>
  );
}
