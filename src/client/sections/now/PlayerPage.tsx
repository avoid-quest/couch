import { FullscreenButton } from "@avoid.quest/ui/video";
import { useLocation } from "@tanstack/react-router";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useEffectEvent,
} from "react";

import { IdentifySong } from "@/components/IdentifySong";
import { PlaybackGear } from "@/components/PlaybackGear";
import { playbackCapabilities } from "@/components/PlaybackTransport";
import { coverAt } from "@/cover";
import { restoreDetailFocus } from "@/detail-navigation";
import { cn } from "@/lib/utils";
import { usePageLight } from "@/light";
import { isByKeys, openLayer } from "@/navigation";
import { useHere } from "@/session/here";
import { playbackControls } from "@/session/playback-controls";
import { useSessionGate } from "@/session/session-context";
import { useStateFor } from "@/state-for";
import { isInNotice } from "@/toasts";
import { useCouchHotkeys } from "@/useCouchHotkeys";
import { useRoomForText } from "@/useRoom";

import { NextUp } from "./NextUp";
import { hasChapters } from "./player-presentation";
import { PlayerBand } from "./PlayerBand";
import { PlayerInfo } from "./PlayerInfo";
import { PlayerPicture } from "./PlayerPicture";
import { PlayerStatus } from "./PlayerStatus";
import { PlayerSummary } from "./PlayerSummary";
import { PlayerTop } from "./PlayerTop";
import { QueuePanel } from "./QueuePanel";
import { useHeardHere } from "./StationDay";
import { useControlsShown } from "./useControlsShown";
import { usePlayerCopy } from "./usePlayerCopy";
import { usePlayerFullscreen } from "./usePlayerFullscreen";
import { usePlayerInfo } from "./usePlayerInfo";
import { usePlayerKeys, wayOnButton } from "./usePlayerKeys";
import { usePlaying } from "./usePlaying";

export function PlayerPage({
  queueOpen: requestedQueueOpen,
  onQueueOpenChange,
}: { queueOpen?: boolean; onQueueOpenChange?: (open: boolean) => void } = {}) {
  const fullscreen = usePlayerFullscreen();
  const exitFullscreen = fullscreen.exit;
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- The browser leaves full screen with the page.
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
  const firstTransport = () =>
    root.current?.querySelector<HTMLElement>(
      "button[data-play-button]:not(:disabled)"
    );
  const surface = () =>
    root.current?.querySelector<HTMLElement>("[data-player-surface]");

  const [localQueueOpen, setLocalQueueOpen] = useState(false);
  const queueOpen =
    playbackControls(state).queue && (requestedQueueOpen ?? localQueueOpen);
  const [chaptersFor, setChaptersFor] = useState<string | null>(null);
  const chaptersOpen =
    !!chaptersFor &&
    chaptersFor === player?.playbackId &&
    hasChapters(player) &&
    !queueOpen;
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
    [onQueueOpenChange, chaptersOpen]
  );
  const focusAfter = (to: HTMLElement | true) => {
    const isLeft = isReplaced.current;
    isReplaced.current = false;
    return isLeft ? false : to;
  };
  const closeQueue = useCallback(() => setQueueOpen(false), [setQueueOpen]);
  const openedFromPicture = useRef(false);

  const [isPanelOpen, setIsPanelOpen] = useStateFor(
    `${active} ${player?.playbackId}`,
    () => false
  );
  const panel = !!current && active && !!player?.playbackId && isPanelOpen;

  const info = usePlayerInfo(surface);
  const autoHide =
    connected && player?.status === "playing" && !artworkStage && !sharing;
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
  const settleFocus = useEffectEvent(() => {
    if (queueOpen || document.querySelector(openLayer)) return;
    const wayOn = root.current?.querySelector<HTMLElement>(wayOnButton);
    const start =
      isByKeys() &&
      tvPresentation &&
      (wayOn ?? (osd ? null : firstTransport()));
    const at = document.activeElement;
    if (
      at instanceof HTMLElement &&
      root.current?.contains(at) &&
      !at.matches(":disabled, [inert] *") &&
      !(start && at === surface())
    )
      return;
    if (restoreDetailFocus(location.state.detailFocus)) return;
    (start || surface())?.focus({ preventScroll: true });
  });
  const visit = location.state.__TSR_key;
  const status = player?.status;
  const currentId = current?.id;
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- The player keeps the focus when what had it is gone from the page.
  useEffect(() => {
    const frame = requestAnimationFrame(() => settleFocus());
    return () => cancelAnimationFrame(frame);
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Each of these can take away the button that has the focus.
  }, [tvPresentation, osd, currentId, status, transportReady, visit]);
  const hidesCursor = nativeHost && !!current && !shown;
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- The app's window hides the pointer with the controls.
  useEffect(() => {
    if (!hidesCursor) return;
    document.documentElement.toggleAttribute("data-cursor-hidden", true);
    return () => {
      document.documentElement.toggleAttribute("data-cursor-hidden", false);
    };
  }, [hidesCursor]);
  usePlayerKeys({
    root,
    surface,
    firstTransport,
    shown,
    hide,
    wake,
    panel,
    closePanel: () => setIsPanelOpen(false),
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
  const pressInfo = useEffectEvent(toggleInfo);
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- The remote's Info key arrives as an event on the window.
  useEffect(() => {
    const press = () => pressInfo();
    window.addEventListener("couch-info", press);
    return () => window.removeEventListener("couch-info", press);
  }, []);
  useCouchHotkeys([
    {
      hotkey: "F",
      enabled: fullscreen.supported,
      action: () => void fullscreen.toggle(),
    },
    { hotkey: "I", enabled: !!current, action: toggleInfo },
  ]);

  usePageLight(
    artworkStage ? coverAt(artwork.thumbnail, artwork.images, 16) : undefined
  );
  const pictureUnmapped =
    useHere(player?.playbackId).unaligned ||
    player?.timeline?.mapping === "unavailable";
  const [identifyControls, setIdentifyControls] =
    useState<HTMLDivElement | null>(null);
  const { guide } = usePlayerCopy();
  const songs = useHeardHere(artworkStage && canIdentify);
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
    setIsPanelOpen(open);
    if (open) wake(true);
  };
  return (
    // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- Whatever somebody does in the player brings its controls back.
    <section
      ref={root}
      className={cn(
        "player-page beside-sheet fixed inset-0 isolate overflow-hidden",
        !artworkStage && "bg-black",
        !shown && "cursor-none [&_*]:cursor-none"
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
        wake(
          !!event.target.closest("[data-player-band], [data-player-top]") ||
            undefined
        )
      }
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
        <output className="text-muted-foreground absolute top-20 left-(--gutter) z-20 block max-w-prose text-sm">
          This browser can&apos;t keep the picture in step with the sound. Try
          another browser or device.
        </output>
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
              {osd && fullscreen.supported && (
                <FullscreenButton fullscreen={fullscreen} />
              )}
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
            <PlayerSummary
              info={info.info}
              infoRegion={info.region}
              songs={songs}
              guide={guide}
            />
          )}
        </div>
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
      {osd && state && !queueOpen && !panel && !info.info && (
        <NextUp state={state} run={run} />
      )}
      {info.overPicture && (
        <PlayerInfo region={info.region} onClose={() => info.show(false)} />
      )}
      {current && (
        <PlayerBand
          surface={surface}
          shown={shown}
          peek={peek}
          queueOpen={queueOpen}
          setQueueOpen={(open) => {
            if (open) openedFromPicture.current = false;
            setQueueOpen(open);
          }}
          queueFocus={() =>
            focusAfter((openedFromPicture.current && surface()) || true)
          }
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
