import { FullscreenButton } from "@avoid.quest/ui/video";
import { useLocation } from "@tanstack/react-router";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useEffectEvent,
  type RefObject,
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

type Playing = ReturnType<typeof usePlaying>;
type Find = () => HTMLElement | null | undefined;

function useSides(
  { state, player }: Playing,
  surface: Find,
  requested?: boolean,
  onRequest?: (open: boolean) => void
) {
  const [isOpenHere, setIsOpenHere] = useState(false);
  const queueOpen = playbackControls(state).queue && (requested ?? isOpenHere);
  const [chaptersFor, setChaptersFor] = useState<string | null>(null);
  const chaptersOpen =
    !!chaptersFor &&
    chaptersFor === player?.playbackId &&
    hasChapters(player) &&
    !queueOpen;
  const isReplaced = useRef(false);
  const isFromPicture = useRef(false);
  const setQueueOpen = useCallback(
    (open: boolean) => {
      if (open) {
        isReplaced.current = chaptersOpen;
        setChaptersFor(null);
      }
      if (onRequest) onRequest(open);
      else setIsOpenHere(open);
    },
    [onRequest, chaptersOpen]
  );
  const focusAfter = (to: HTMLElement | true) => {
    const isLeft = isReplaced.current;
    isReplaced.current = false;
    return isLeft ? false : to;
  };
  return {
    queueOpen,
    chaptersOpen,
    setQueueOpen: (open: boolean) => {
      if (open) isFromPicture.current = false;
      setQueueOpen(open);
    },
    openFromPicture: () => {
      isFromPicture.current = true;
      setQueueOpen(true);
    },
    setChaptersOpen: (open: boolean) => {
      isReplaced.current = open && queueOpen;
      if (open) setQueueOpen(false);
      setChaptersFor((open && player?.playbackId) || null);
    },
    queueFocus: () => focusAfter((isFromPicture.current && surface()) || true),
    chaptersFocus: () => focusAfter(true),
  };
}

function useSettledFocus(
  root: RefObject<HTMLElement | null>,
  surface: Find,
  firstTransport: Find,
  isCovered: boolean,
  { tvPresentation, osd, current, player, state, connected }: Playing
) {
  const { detailFocus, __TSR_key: visit } = useLocation().state;
  const { transportReady } = playbackCapabilities(state, connected);
  const settle = useEffectEvent(() => {
    if (isCovered || document.querySelector(openLayer)) return;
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
    if (restoreDetailFocus(detailFocus)) return;
    (start || surface())?.focus({ preventScroll: true });
  });
  const status = player?.status;
  const currentId = current?.id;
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- The player keeps the focus when what had it is gone from the page.
  useEffect(() => {
    const frame = requestAnimationFrame(() => settle());
    return () => cancelAnimationFrame(frame);
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Each of these can take away the button that has the focus.
  }, [tvPresentation, osd, currentId, status, transportReady, visit]);
}

function Identifying({
  playing: { credentials, connected, state, player, current },
  controls,
}: {
  playing: Playing;
  controls: HTMLDivElement | null;
}) {
  if (!player?.playbackId) return null;
  const key = JSON.stringify([
    credentials.origin,
    credentials.token,
    state?.playback,
    player.playbackId,
    current?.id,
    current?.source,
  ]);
  return (
    // oxlint-disable-next-line shadcn/no-arbitrary-values -- It ends where the other things over the picture do.
    <div className="bg-media/70 absolute top-(--player-top) left-(--gutter) z-20 max-w-[calc(100%-2*var(--gutter))] rounded-lg px-3 empty:hidden">
      <IdentifySong
        key={key}
        credentials={credentials}
        playbackId={player.playbackId}
        connected={connected}
        controls={controls}
      />
    </div>
  );
}

// oxlint-disable-next-line complexity -- The page puts its parts together: nearly each condition shows or hides one of them.
export function PlayerPage({
  queueOpen: requestedQueueOpen,
  onQueueOpenChange,
}: { queueOpen?: boolean; onQueueOpenChange?: (open: boolean) => void } = {}) {
  const fullscreen = usePlayerFullscreen();
  const exitFullscreen = fullscreen.exit;
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- The browser leaves full screen with the page.
  useEffect(() => () => void exitFullscreen(), [exitFullscreen]);
  const { nativeHost } = useSessionGate();
  const playing = usePlaying();
  const {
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
    canIdentify,
  } = playing;
  const root = useRef<HTMLElement>(null);
  const isPhone = !useRoomForText();
  const firstTransport = () =>
    root.current?.querySelector<HTMLElement>(
      "button[data-play-button]:not(:disabled)"
    );
  const surface = () =>
    root.current?.querySelector<HTMLElement>("[data-player-surface]");
  const sides = useSides(
    playing,
    surface,
    requestedQueueOpen,
    onQueueOpenChange
  );
  const { queueOpen, chaptersOpen } = sides;
  const [isPanelOpen, setIsPanelOpen] = useStateFor(
    `${active} ${player?.playbackId}`,
    () => false
  );
  const panel = !!current && active && !!player?.playbackId && isPanelOpen;

  const { info, overPicture, region, show } = usePlayerInfo(surface);
  const closeInfo = () => show(false);
  const autoHide =
    connected &&
    player?.status === "playing" &&
    !artworkStage &&
    !playing.sharing;
  const { shown, peek, hide, wake } = useControlsShown({
    root,
    surface,
    tvPresentation,
    peeks: tvPresentation && osd,
    hides: autoHide,
    held: panel || queueOpen || chaptersOpen,
    covered: overPicture,
  });
  useSettledFocus(root, surface, firstTransport, queueOpen, playing);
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
      wake(true);
      sides.openFromPicture();
    },
    closeQueue: () => sides.setQueueOpen(false),
    info,
    infoOverPicture: overPicture,
    closeInfo,
    fullscreen,
  });
  const toggleInfo = () => {
    if (!artworkStage) {
      if (!info) hide();
      show(!info);
      return;
    }
    if (queueOpen) sides.setQueueOpen(false);
    show(queueOpen || !info);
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
  const isOutOfStep =
    useHere(player?.playbackId).unaligned ||
    player?.timeline?.mapping === "unavailable";
  const [identifyControls, setIdentifyControls] =
    useState<HTMLDivElement | null>(null);
  const { guide } = usePlayerCopy();
  const songs = useHeardHere(artworkStage && canIdentify);
  if (!current && !queueOpen && !playerTarget) return null;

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
        !artworkStage && "bg-media",
        !shown && "cursor-none [&_*]:cursor-none"
      )}
      data-page="Now"
      data-osd={osd || undefined}
      data-artwork-stage={artworkStage || undefined}
      data-info={info || undefined}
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
        closeInfo={overPicture ? closeInfo : undefined}
        fullscreen={fullscreen}
      />
      {osd && <PlayerStatus />}
      {canIdentify && (
        <Identifying playing={playing} controls={identifyControls} />
      )}
      {isOutOfStep && (
        <output className="text-muted-foreground absolute top-20 left-(--gutter) z-20 block max-w-prose text-sm">
          This browser can&apos;t keep the picture in step with the sound. Try
          another browser or device.
        </output>
      )}
      <PlayerTop
        shown={shown}
        peek={peek}
        infoShown={info && !queueOpen}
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
              info={info}
              infoRegion={region}
              songs={songs}
              guide={guide}
            />
          )}
        </div>
        {queueOpen && !current && (
          <aside data-player-queue className="player-queue">
            <QueuePanel
              state={state}
              credentials={playing.credentials}
              connected={connected}
              available={playing.available}
              run={run}
            />
          </aside>
        )}
      </div>
      {osd && state && !queueOpen && !panel && !info && (
        <NextUp state={state} run={run} />
      )}
      {overPicture && <PlayerInfo region={region} onClose={closeInfo} />}
      {current && (
        <PlayerBand
          surface={surface}
          shown={shown}
          peek={peek}
          queueOpen={queueOpen}
          setQueueOpen={sides.setQueueOpen}
          queueFocus={sides.queueFocus}
          chaptersFocus={sides.chaptersFocus}
          panel={panel}
          setPanel={openPanel}
          chaptersOpen={chaptersOpen}
          setChaptersOpen={sides.setChaptersOpen}
          fullscreen={fullscreen}
        />
      )}
    </section>
  );
}
