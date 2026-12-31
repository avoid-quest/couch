import { Link } from "@tanstack/react-router";
import { ChevronRight, Settings } from "lucide-react";
import { useRef, type MouseEvent } from "react";
import { Button, Popover, PopoverTrigger } from "@avoid.quest/ui";
import { ButtonLink } from "@/components/ButtonLink";
import { PlaybackMenu, playbackMenuRow } from "@/components/PlaybackSettings";
import { playbackCapabilities } from "@/components/PlaybackTransport";
import { detailHref, queueItemLocation, useDetailNavigation } from "@/detail-navigation";
import { isAudioOnly } from "@/sections/now/player-presentation";
import { useShell } from "@/sections/shell/shell-context";
import { livePlayback, playbackControls } from "@/session/playback-controls";
import type { ClientSessionState } from "@/session/session";
import type { Action } from "../../shared/protocol";

/**
 * The gear and its menu, for whatever plays, here or on another device. A capture has nothing in it. `detailsFocus` is
 * the control that Back from Details returns to; without one the page chooses.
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
  detailsFocus: (event: MouseEvent) => string | undefined;
  className?: string;
}) {
  const { credentials, current } = useShell();
  const detailNavigation = useDetailNavigation();
  const gear = useRef<HTMLButtonElement>(null);
  if (!current || current.liveSourceId || livePlayback(state)) return null;
  const { player, preferences } = state;
  const permitted = !!preferences && playbackControls(state).programme;
  const playback = state.playbacks?.find((item) => item.id === state.playback);
  const details = queueItemLocation(current);
  const openDetails = (event: MouseEvent<HTMLAnchorElement>) => {
    onOpenChange(false);
    if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    detailNavigation.open(details, detailsFocus(event));
  };
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger
        ref={gear}
        render={<Button variant="ghost" size="icon-lg" className={className} />}
        data-panel="settings"
        aria-label="Playback"
        title="Playback"
        disabled={!permitted}
      >
        <Settings aria-hidden="true" />
      </PopoverTrigger>
      {open && permitted && (
        <PlaybackMenu
          entry={current}
          player={player}
          ready={playbackCapabilities(state, connected).transportReady}
          connected={connected}
          credentials={credentials}
          preferences={preferences}
          profile={state.activeProfile}
          videoQualities={state.videoQualities}
          onCommand={run}
          controls={state.controls}
          tracks={!isAudioOnly(playback, current, player.tracks)}
          trigger={gear.current}
          details={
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
          }
        />
      )}
    </Popover>
  );
}
