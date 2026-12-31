import { Link } from "@tanstack/react-router";
import { ChevronRight, Settings } from "lucide-react";
import { useRef, useState, type MouseEvent } from "react";
import { Button } from "@avoid.quest/ui";
import { ButtonLink } from "@/components/ButtonLink";
import { lazyNamed, LoadBoundary } from "@/components/LazyPart";
import type { PlaybackView } from "@/components/PlaybackSettings";
import { playbackCapabilities } from "@/components/PlaybackTransport";
import { ToolPanel } from "@/components/ToolPanel";
import { detailHref, queueItemLocation, useDetailNavigation } from "@/detail-navigation";
import { isAudioOnly } from "@/sections/now/player-presentation";
import { useShell } from "@/sections/shell/shell-context";
import { livePlayback, playbackControls } from "@/session/playback-controls";
import type { ClientSessionState } from "@/session/session";
import type { Action } from "../../shared/protocol";

export const playbackMenuRow = "h-11 w-full justify-start gap-3 px-2 font-normal";

const PlaybackMenu = lazyNamed(
  () => import("@/components/PlaybackSettings"),
  (loaded) => loaded.PlaybackMenu,
);

/**
 * Options, for whatever plays, here or on another device. A capture has nothing in it. Where what plays has no menu of its
 * own (the bar), Details ends the rows, and `detailsFocus` is the control that Back from there returns to.
 */
export function PlaybackGear({
  state,
  connected,
  run,
  open,
  onOpenChange,
  detailsFocus,
  className,
}: {
  state: ClientSessionState;
  connected: boolean;
  run: (action: Action) => Promise<boolean>;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  detailsFocus?: (event: MouseEvent) => string | undefined;
  className?: string;
}) {
  const { credentials, current } = useShell();
  const detailNavigation = useDetailNavigation();
  const gear = useRef<HTMLButtonElement>(null);
  const [view, setView] = useState<PlaybackView | null>(null);
  if (!current || current.liveSourceId || livePlayback(state)) return null;
  const { player, preferences } = state;
  const permitted = !!preferences && playbackControls(state).programme;
  const playback = state.playbacks?.find((item) => item.id === state.playback);
  const details = queueItemLocation(current);
  const openDetails = (event: MouseEvent<HTMLAnchorElement>) => {
    onOpenChange(false);
    if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    detailNavigation.open(details, detailsFocus?.(event));
  };
  const { transportReady, seekable } = playbackCapabilities(state, connected);
  const tracks = !isAudioOnly(playback, current, player.tracks);
  // A station has nothing to choose: no button for it.
  if (!tracks && !seekable && !detailsFocus) return null;
  return (
    <ToolPanel
      anchor={gear}
      title="Options"
      open={open}
      onOpenChange={(next, { reason, cancel }) => {
        // Back in a setting returns to the rows, as on a TV's own menus: a phone's own Back closes a sheet by its actions.
        if (!next && view && (reason === "escape-key" || reason === "imperative-action")) {
          cancel();
          setView(null);
          return;
        }
        setView(null);
        onOpenChange(next);
      }}
      trigger={
        <Button
          ref={gear}
          variant="ghost"
          size="icon-lg"
          className={className}
          data-panel="settings"
          aria-label="Options"
          title="Options"
          disabled={!permitted}
          onPointerEnter={PlaybackMenu.preload}
          onFocus={PlaybackMenu.preload}
        >
          <Settings aria-hidden="true" />
        </Button>
      }
    >
      {open && permitted && (
        <LoadBoundary title="Options didn't load">
          <PlaybackMenu
            view={view}
            setView={setView}
            entry={current}
            player={player}
            ready={transportReady}
            connected={connected}
            credentials={credentials}
            preferences={preferences}
            profile={state.activeProfile}
            videoQualities={state.videoQualities}
            onCommand={run}
            controls={state.controls}
            tracks={tracks}
            details={
              detailsFocus && (
                <ButtonLink
                  variant="ghost"
                  className={playbackMenuRow}
                  render={<Link to={detailHref(details)} />}
                  aria-label="Details"
                  onClick={openDetails}
                >
                  Details
                  <ChevronRight aria-hidden="true" className="-mr-1 ml-auto" />
                </ButtonLink>
              )
            }
          />
        </LoadBoundary>
      )}
    </ToolPanel>
  );
}
