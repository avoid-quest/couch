import { livePlayback } from "@/session/playback-controls";
import { deviceId } from "@/session/device-id";
import { useCouchPlayer } from "@/components/CouchPlayer";
import { useCouchHotkeys } from "@/useCouchHotkeys";
import type { RefObject } from "react";
import { useSessionGate } from "@/session/session-context";
import { muted, playbackCapabilities } from "@/components/PlaybackTransport";
import { pressOnPicture } from "@/sections/now/picture-keys";
import { hasUpNext } from "@/sections/now/UpNextButton";
import { useShell } from "./shell-context";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@avoid.quest/ui";
import { LayerHeader } from "@/components/Layer";

const help = [
  ["K / Space", "Play or pause"],
  ["Hold Space", "Play at 2× while held in the player"],
  ["< / >", "Slower / faster in the player"],
  ["J / L", "Back / forward 10 seconds"],
  ["← / →", "Back / forward 5 seconds in the player"],
  ["↑ / ↓", "Raise / lower volume in the player"],
  ["0–9", "Jump to 0–90%"],
  ["M", "Mute or unmute"],
  ["C", "Toggle subtitles"],
  ["F", "Toggle fullscreen in the player"],
  ["I", "Show or hide info in the player"],
  ["Shift + N", "Next"],
  ["H / S", "Home / Saved"],
  ["/", "Search"],
  [",", "Settings"],
  ["P / Q", "Player / Up next"],
  ["Esc", "Close panel or go back"],
  ["?", "Keyboard shortcuts"],
];

export function KeyboardShortcuts({
  open,
  onOpenChange,
  openerRef,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  openerRef: RefObject<HTMLElement | null>;
}) {
  const shell = useShell();
  const { state, connected, run } = useSessionGate();
  const store = useCouchPlayer();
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
  const seekBy = (seconds: number) => store.state.seek(store.state.currentTime + seconds);
  const toggle = () => (store.state.paused ? store.state.play() : store.state.pause());
  // On the player the picture's own keys act, which also show what they did.
  const onPicture = (key: string, elsewhere: () => void) => () => {
    if (section !== "Now" || live || !pressOnPicture(key)) elsewhere();
  };
  // A Live listener controls its own sound, even while controlling a TV.
  const own = live ? state?.devices?.find((device) => device.id === deviceId()) : undefined;
  const canVolume = live ? connected && !!own?.online : available && audioReady;
  const liveArrows = section === "Now" && live && canVolume;
  const liveVolume = (delta: number) =>
    void run({
      type: "volume",
      deviceId: deviceId(),
      volume: Math.max(0, Math.min(100, (own?.volume ?? 0) + delta)),
    });
  useCouchHotkeys([
    { hotkey: "K", enabled: canTogglePaused && !live, action: onPicture("k", toggle) },
    {
      hotkey: "Space",
      enabled: canTogglePaused && !live && section !== "Now",
      backgroundOnly: true,
      action: toggle,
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
              : { type: "mute", muted: !muted(state) },
          ),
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
    ...(["0", "1", "2", "3", "4", "5", "6", "7", "8", "9"] as const).map((hotkey, digit) => ({
      hotkey,
      enabled: seek,
      action: onPicture(hotkey, () => {
        if (store.state.duration > 0) store.state.seek((store.state.duration * digit) / 10);
      }),
    })),
    {
      hotkey: "Shift+N",
      enabled: nextReady && hasNext,
      action: () => {
        if (player?.playbackId) void run({ type: "next", playbackId: player.playbackId });
      },
    },
    { hotkey: "H", action: () => shell.changeSection("Home") },
    { hotkey: "S", action: () => shell.changeSection("Saved") },
    { hotkey: "/", action: shell.focusSearch },
    { hotkey: ",", action: () => shell.changeSection("Settings") },
    { hotkey: "P", enabled: !!current, action: () => shell.openPlayer() },
    { hotkey: "Q", enabled: hasUpNext(state), action: () => shell.openPlayer("queue") },
    {
      hotkey: "?",
      action: () => {
        openerRef.current = document.activeElement as HTMLElement;
        onOpenChange(true);
      },
    },
  ]);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        size="lg"
        className="max-h-[calc(85dvh/var(--interface-scale))]"
        // Opened with nothing in focus, it leaves it so: on the page's first button Space would no longer play and pause.
        finalFocus={() => openerRef.current !== document.body && openerRef.current}
      >
        <LayerHeader>
          <DialogTitle>Keyboard shortcuts</DialogTitle>
          <DialogDescription>
            Shortcuts work in the player, and while browsing. Typing and open panels keep their own
            keys, and Space and the arrows leave a focused control alone.
          </DialogDescription>
        </LayerHeader>
        <dl className="divide-y text-sm">
          {help.map(([keys, label]) => (
            <div key={keys} className="flex items-center justify-between gap-6 py-2">
              <dt>{label}</dt>
              <dd className="shrink-0">
                <kbd className="font-sans text-muted-foreground">{keys}</kbd>
              </dd>
            </div>
          ))}
        </dl>
      </DialogContent>
    </Dialog>
  );
}
