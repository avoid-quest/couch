import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation } from "@tanstack/react-router";
import { FullscreenButton } from "@avoid.quest/ui/video";
import { usePageLight } from "@/light";
import { IdentifySong } from "@/components/IdentifySong";
import { PlaybackGear } from "@/components/PlaybackGear";
import { playbackCapabilities } from "@/components/PlaybackTransport";
import { coverAt } from "@/cover";
import { restoreDetailFocus } from "@/detail-navigation";
import { cn } from "@/lib/utils";
import { isByKeys, openLayer } from "@/navigation";
import { useHere } from "@/session/here";
import { playbackControls } from "@/session/playback-controls";
import { useSessionGate } from "@/session/session-context";
import { isInNotice } from "@/toasts";
import { useCouchHotkeys } from "@/useCouchHotkeys";
import { useRoomForText } from "@/useDesktop";
import { NextUp } from "./NextUp";
import { PlayerBand } from "./PlayerBand";
import { PlayerInfo } from "./PlayerInfo";
import { PlayerPicture } from "./PlayerPicture";
import { PlayerStatus } from "./PlayerStatus";
import { PlayerSummary } from "./PlayerSummary";
import { PlayerTop } from "./PlayerTop";
import { QueuePanel } from "./QueuePanel";
import { useControlsShown } from "./useControlsShown";
import { usePlayerFullscreen } from "./usePlayerFullscreen";
import { usePlayerInfo } from "./usePlayerInfo";
import { usePlayerKeys, wayOnButton } from "./usePlayerKeys";
import { useHeardHere } from "./StationDay";
import { hasChapters } from "./player-presentation";
import { usePlayerCopy } from "./usePlayerCopy";
import { usePlaying } from "./usePlaying";

export function PlayerPage({
  queueOpen: requestedQueueOpen,
  onQueueOpenChange,
}: { queueOpen?: boolean; onQueueOpenChange?: (open: boolean) => void } = {}) {
  const fullscreen = usePlayerFullscreen();
  // Leaving the player, by any route, leaves the full screen it entered.
  const exitFullscreen = fullscreen.exit;
  useEffect(() => () => void exitFullscreen(), [exitFullscreen]);
  const { nativeHost } = useSessionGate();
  const {
    credentials,
    available,
    active,
    current,
    state,
    connected,
    run,
    tvPresentation,
    playerTarget,
    player,
    artwork,
    artworkStage,
    osd,
    sharing,
    canIdentify,
  } = usePlaying();
  const location = useLocation();
  const root = useRef<HTMLElement>(null);
  const isPhone = !useRoomForText();
  // Only Pause, never Stop: until it can be pressed, the next OK would stop it all.
  const firstTransport = () =>
    root.current?.querySelector<HTMLElement>("button[data-play-button]:not(:disabled)");
  const surface = () => root.current?.querySelector<HTMLElement>("[data-player-surface]");

  const [localQueueOpen, setLocalQueueOpen] = useState(false);
  const queueOpen = playbackControls(state).queue && (requestedQueueOpen ?? localQueueOpen);
  // The chapters are those of what plays: another item, which may have none, closes them. Of the two lists at the side one
  // is open at a time.
  const [chaptersFor, setChaptersFor] = useState<string | null>(null);
  const chaptersOpen =
    !!chaptersFor && chaptersFor === player?.playbackId && hasChapters(player) && !queueOpen;
  // The list that takes the other's place has the focus, so the one that goes leaves it alone.
  const isReplaced = useRef(false);
  const setQueueOpen = useCallback(
    (open: boolean) => {
      if (open) {
        isReplaced.current = chaptersOpen;
        setChaptersFor(null);
      }
      if (onQueueOpenChange) onQueueOpenChange(open);
      else setLocalQueueOpen(open);
    },
    [onQueueOpenChange, chaptersOpen],
  );
  const focusAfter = (to: HTMLElement | true) => {
    const isLeft = isReplaced.current;
    isReplaced.current = false;
    return isLeft ? false : to;
  };
  const queueTrigger = useRef<HTMLButtonElement>(null);
  const clickOpened = useRef<Element | null>(null);
  const closeQueue = useCallback(() => setQueueOpen(false), [setQueueOpen]);
  // A TV's Down opened it from the picture, which gets the focus back.
  const openedFromPicture = useRef(false);

  // The gear's menu belongs to what plays: another item closes it.
  const [panelFor, setPanelFor] = useState<string | null>(null);
  const panel = !!current && active && !!panelFor && panelFor === player?.playbackId;
  useEffect(() => {
    setPanelFor(null);
  }, [active, player?.playbackId]);

  const info = usePlayerInfo(surface);
  // While this device shares, the bands stay up, so the top band's Stop sharing stays on screen.
  const autoHide = connected && player?.status === "playing" && !artworkStage && !sharing;
  const { shown, peek, hide, wake } = useControlsShown({
    root,
    surface,
    tvPresentation,
    peeks: tvPresentation && osd,
    hides: autoHide,
    held: panel || queueOpen || chaptersOpen,
    covered: info.overPicture,
  });
  const { transportReady } = playbackCapabilities(state, connected);
  // Unattended playback starts on the picture so automatic focus cannot pin the bands open.
  // A TV's keys act on a picture; beside artwork, and where something is wrong, they start on what can be pressed.
  useEffect(() => {
    if (queueOpen) return;
    const frame = requestAnimationFrame(() => {
      // An open panel keeps the keys, also while its own control is busy: one more OK would press Stop beneath it.
      if (document.querySelector(openLayer)) return;
      const wayOn = root.current?.querySelector<HTMLElement>(wayOnButton);
      const start = isByKeys() && tvPresentation && (wayOn ?? (osd ? null : firstTransport()));
      const at = document.activeElement;
      // The picture only holds the focus until something can be pressed.
      if (
        at instanceof HTMLElement &&
        root.current?.contains(at) &&
        // Controls that hide with the focus in them lose it a moment later.
        !at.matches(":disabled, [inert] *") &&
        !(start && at === surface())
      )
        return;
      if (restoreDetailFocus(location.state.detailFocus)) return;
      (start || surface())?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [tvPresentation, osd, current?.id, player?.status, transportReady, location.state.__TSR_key]);
  useEffect(() => {
    if (!nativeHost || !current || shown) return;
    document.documentElement.toggleAttribute("data-cursor-hidden", true);
    return () => {
      document.documentElement.toggleAttribute("data-cursor-hidden", false);
    };
  }, [nativeHost, !!current, shown]);
  usePlayerKeys({
    root,
    surface,
    firstTransport,
    shown,
    peek,
    hide,
    wake,
    autoHide,
    panel,
    closePanel: () => setPanelFor(null),
    queueOpen,
    openQueue: () => {
      openedFromPicture.current = true;
      wake(true);
      setQueueOpen(true);
    },
    closeQueue,
    info: info.info,
    infoOverPicture: info.overPicture,
    closeInfo: () => info.show(false),
    fullscreen,
  });
  // Info, from the I key, the menu or a remote's Info key (dispatchTvRoute), over Up next shows Info. Over a picture
  // it opens over the bottom of the picture with the controls hidden, focus on its first button.
  const toggleInfo = () => {
    if (!artworkStage) {
      if (!info.info) hide();
      info.show(!info.info);
      return;
    }
    const open = queueOpen || !info.info;
    if (queueOpen) closeQueue();
    info.show(open);
  };
  useEffect(() => {
    window.addEventListener("couch-info", toggleInfo);
    return () => window.removeEventListener("couch-info", toggleInfo);
  });
  useCouchHotkeys([
    { hotkey: "F", enabled: fullscreen.supported, action: fullscreen.toggle },
    { hotkey: "I", enabled: !!current, action: toggleInfo },
  ]);

  usePageLight(artworkStage ? coverAt(artwork.thumbnail, artwork.images, 16) : undefined);
  const pictureUnmapped =
    useHere(player?.playbackId).unaligned || player?.timeline?.mapping === "unavailable";
  const [identifyControls, setIdentifyControls] = useState<HTMLDivElement | null>(null);
  // Beside artwork stands what belongs to it, once there is any.
  const { guide } = usePlayerCopy();
  const songs = useHeardHere(artworkStage && canIdentify);
  // An explicitly opened queue remains available after playback stops.
  if (!current && !queueOpen && !playerTarget) return null;

  const identifyKey = JSON.stringify([
    credentials.origin,
    credentials.token,
    state?.playback,
    player?.playbackId,
    current?.id,
    current?.source,
  ]);
  const heardFrom = canIdentify ? player?.playbackId : undefined;

  const openPanel = (open: boolean) => {
    setPanelFor((open && player?.playbackId) || null);
    if (open) wake(true);
  };
  return (
    <section
      ref={root}
      className={cn(
        "player-page beside-sheet fixed inset-0 isolate overflow-hidden",
        !artworkStage && "bg-black",
        !shown && "cursor-none [&_*]:cursor-none",
      )}
      data-page="Now"
      data-osd={osd || undefined}
      data-artwork-stage={artworkStage || undefined}
      data-info={info.info || undefined}
      data-queue-open={(queueOpen && !current) || undefined}
      data-player-idle={!current || undefined}
      aria-label="Player"
      onPointerMove={() => wake(true)}
      onFocus={(event) =>
        wake(!!event.target.closest("[data-player-band], [data-player-top]") || undefined)
      }
      // A press on the line takes the focus from the picture. The controls would push it away from under the finger,
      // and "Tap to hear" would hear nothing.
      onBlur={(event) => {
        if (!isInNotice(event.relatedTarget)) wake();
      }}
    >
      <PlayerPicture
        shown={shown}
        autoHide={autoHide}
        hide={hide}
        wake={wake}
        panel={panel}
        closeInfo={info.overPicture ? () => info.show(false) : undefined}
        fullscreen={fullscreen}
      />
      {osd && <PlayerStatus />}
      {heardFrom && (
        <div className="absolute top-(--player-top) left-(--gutter) z-20 max-w-[calc(100%-2*var(--gutter))] rounded-lg bg-black/70 px-3 empty:hidden">
          <IdentifySong
            key={identifyKey}
            credentials={credentials}
            playbackId={heardFrom}
            connected={connected}
            controls={identifyControls}
          />
        </div>
      )}
      {pictureUnmapped && (
        <p
          role="status"
          className="absolute left-(--gutter) top-20 z-20 max-w-prose text-sm text-muted-foreground"
        >
          This browser can't keep the picture in step with the sound. Try another browser or device.
        </p>
      )}
      <PlayerTop
        shown={shown}
        peek={peek}
        infoShown={info.info && !queueOpen}
        onInfo={toggleInfo}
        identifyControls={setIdentifyControls}
        options={
          isPhone &&
          state && (
            <>
              {osd && fullscreen.supported && <FullscreenButton fullscreen={fullscreen} />}
              <PlaybackGear
                state={state}
                connected={connected}
                run={run}
                open={panel}
                onOpenChange={openPanel}
              />
            </>
          )
        }
      />
      <div className={cn("player-workspace", playerTarget && "max-sm:top-22!")}>
        <div className="player-main">
          {current && artworkStage && (
            <PlayerSummary info={info.info} infoRegion={info.region} songs={songs} guide={guide} />
          )}
        </div>
        {/* What waits stays after the last thing played, where there is no button for it any more. */}
        {queueOpen && !current && (
          <aside data-player-queue className="player-queue">
            <QueuePanel
              state={state}
              credentials={credentials}
              connected={connected}
              available={available}
              run={run}
            />
          </aside>
        )}
      </div>
      {osd && state && !queueOpen && !panel && !info.info && <NextUp state={state} run={run} />}
      {info.overPicture && <PlayerInfo region={info.region} onClose={() => info.show(false)} />}
      {current && (
        <PlayerBand
          surface={surface}
          shown={shown}
          peek={peek}
          clickOpened={clickOpened}
          queueTrigger={queueTrigger}
          queueOpen={queueOpen}
          setQueueOpen={(open) => {
            if (open) openedFromPicture.current = false;
            setQueueOpen(open);
          }}
          queueFocus={() => focusAfter((openedFromPicture.current && surface()) || true)}
          chaptersFocus={() => focusAfter(true)}
          panel={panel}
          setPanel={openPanel}
          chaptersOpen={chaptersOpen}
          setChaptersOpen={(open) => {
            isReplaced.current = open && queueOpen;
            if (open) setQueueOpen(false);
            setChaptersFor((open && player?.playbackId) || null);
          }}
          fullscreen={fullscreen}
        />
      )}
    </section>
  );
}
