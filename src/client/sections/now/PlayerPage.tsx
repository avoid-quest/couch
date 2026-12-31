import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useLocation } from "@tanstack/react-router";
import { useCloseOnBack } from "@avoid.quest/ui";
import { roomStyle, useArtworkLight } from "@/components/AmbientLight";
import { IdentifySong } from "@/components/IdentifySong";
import { playbackCapabilities, toolPanel } from "@/components/PlaybackTransport";
import { coverAt } from "@/cover";
import { restoreDetailFocus } from "@/detail-navigation";
import { cn } from "@/lib/utils";
import { isByKeys, openLayer } from "@/navigation";
import { useHere } from "@/session/here";
import { playbackControls } from "@/session/playback-controls";
import { useSessionGate } from "@/session/session-context";
import { isInNotice } from "@/toasts";
import { useCouchHotkeys } from "@/useCouchHotkeys";
import { radioNext } from "../../../shared/radio";
import { NextUp } from "./NextUp";
import { PlayerBand } from "./PlayerBand";
import { PlayerBeside } from "./PlayerBeside";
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
import { IdentifyButton, useHeardHere } from "./StationDay";
import { usePlayerCopy } from "./usePlayerCopy";
import { usePlaying } from "./usePlaying";

// From 960px audio's Up next opens over the room beside the title (index.css), so the queue doesn't repeat what plays.
const wideQuery = "(min-width: 960px)";
const subscribeWide = (onChange: () => void) => {
  const media = window.matchMedia(wideQuery);
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
};
const isWide = () => window.matchMedia(wideQuery).matches;

export function PlayerPage({
  queueOpen: requestedQueueOpen,
  onQueueOpenChange,
}: { queueOpen?: boolean; onQueueOpenChange?: (open: boolean) => void } = {}) {
  const fullscreen = usePlayerFullscreen();
  // Leaving the player, by any route, leaves the full screen it entered.
  const exitFullscreen = fullscreen.exit;
  useEffect(() => () => void exitFullscreen(), [exitFullscreen]);
  const { nativeHost, videoQualityPreference } = useSessionGate();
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
    album,
    canIdentify,
  } = usePlaying();
  const location = useLocation();
  const root = useRef<HTMLElement>(null);
  // Only Pause, never Stop: until it can be pressed, the next OK would stop it all.
  const firstTransport = () =>
    root.current?.querySelector<HTMLElement>("button[data-play-button]:not(:disabled)");
  const surface = () => root.current?.querySelector<HTMLElement>("[data-player-surface]");
  const wide = useSyncExternalStore(subscribeWide, isWide);

  const [localQueueOpen, setLocalQueueOpen] = useState(false);
  const queueOpen = playbackControls(state).queue && (requestedQueueOpen ?? localQueueOpen);
  const setQueueOpen = useCallback(
    (open: boolean) => {
      if (onQueueOpenChange) onQueueOpenChange(open);
      else setLocalQueueOpen(open);
    },
    [onQueueOpenChange],
  );
  const queueTrigger = useRef<HTMLButtonElement>(null);
  const queueClose = useRef<HTMLButtonElement>(null);
  const clickOpened = useRef<Element | null>(null);
  const closeQueue = useCallback(() => {
    setQueueOpen(false);
    // Up next is still expanded until the route commits, so one a click opened hands focus to the picture here.
    if (clickOpened.current && clickOpened.current === queueTrigger.current) {
      clickOpened.current = null;
      surface()?.focus({ preventScroll: true });
      return;
    }
    const buttons = [
      queueTrigger.current,
      root.current?.querySelector<HTMLButtonElement>("button[data-play-button]:not(:disabled)"),
    ];
    // A TV's Down opened it from the picture, which has no controls then.
    const isThere = (button?: HTMLElement | null) =>
      !!button?.getClientRects().length && !button.closest("[inert]");
    (buttons.find(isThere) ?? surface())?.focus({ preventScroll: true });
  }, [setQueueOpen]);
  const queueBeside = wide && artworkStage;
  // On a phone each covers the player, so Back closes it first. A remote's Up next opens the player on the list, and Back
  // returns to that remote.
  const [cameForQueue, setCameForQueue] = useState(queueOpen);
  if (cameForQueue && !queueOpen) setCameForQueue(false);
  useCloseOnBack(queueOpen && !wide && !cameForQueue, closeQueue);

  // The gear's menu belongs to what plays: another item closes it.
  const [panelFor, setPanelFor] = useState<string | null>(null);
  const panel = !!current && active && !!panelFor && panelFor === player?.playbackId;
  useEffect(() => {
    setPanelFor(null);
  }, [active, player?.playbackId]);

  const info = usePlayerInfo(surface, wide);
  // While this device shares, the bands stay up, so the top band's Stop sharing stays on screen.
  const autoHide = connected && player?.status === "playing" && !artworkStage && !sharing;
  const { shown, peek, hide, wake } = useControlsShown({
    root,
    surface,
    tvPresentation,
    peeks: tvPresentation && osd,
    hides: autoHide,
    held: panel || queueOpen,
    covered: info.overPicture,
  });
  // Back from a row's Details returns to its opener; else Up next opens on Close.
  useEffect(() => {
    if (queueOpen && !restoreDetailFocus(location.state.detailFocus)) queueClose.current?.focus();
  }, [queueOpen]);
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
    openQueue: () => setQueueOpen(true),
    closeQueue,
    info: info.info,
    infoOverPicture: info.overPicture,
    closeInfo: () => info.show(false),
    fullscreen,
  });
  // Info, from the I key, its button or a remote's Info key (dispatchTvRoute), over Up next shows Info. Over a picture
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
    { hotkey: "I", enabled: artworkStage && !!current, action: toggleInfo },
  ]);

  // Beside the artwork the room takes its colours (docs/design.md, Room).
  const roomLight = useArtworkLight(
    artworkStage ? coverAt(artwork.thumbnail, artwork.images, 16) : undefined,
  );
  const pictureUnmapped =
    useHere(player?.playbackId).unaligned || player?.timeline?.mapping === "unavailable";
  const [identifyControls, setIdentifyControls] = useState<HTMLDivElement | null>(null);
  // Beside artwork stands what belongs to it, once there is any.
  const { guide } = usePlayerCopy();
  const songs = useHeardHere(artworkStage && canIdentify);
  const hasBeside = artworkStage && (!!album || songs.length > 0 || !!radioNext(guide));
  // An explicitly opened queue remains available after playback stops.
  if (!current && !queueOpen && !playerTarget) return null;

  // Up next over a picture grows from its button, as the band's Popovers do; it ends at the tools' edge as they do.
  const queueOrigin = queueOpen
    ? `calc(100% - ${(queueTrigger.current?.offsetWidth ?? 0) / 2 - (toolPanel(queueTrigger.current).alignOffset ?? 0)}px) 100%`
    : undefined;
  const identifyKey = JSON.stringify([
    credentials.origin,
    credentials.token,
    state?.playback,
    player?.playbackId,
    current?.id,
    current?.source,
  ]);
  const heardFrom = canIdentify ? player?.playbackId : undefined;

  return (
    <section
      ref={root}
      style={artworkStage ? roomStyle(roomLight) : undefined}
      className={cn(
        "player-page fixed inset-0 isolate overflow-hidden bg-background",
        !shown && "cursor-none [&_*]:cursor-none",
      )}
      data-page="Now"
      data-osd={osd || undefined}
      data-artwork-stage={artworkStage || undefined}
      data-info={info.info || undefined}
      data-queue-open={queueOpen || undefined}
      data-player-idle={!current || undefined}
      data-beside={hasBeside || undefined}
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
      {/* Video keeps black letterbox bars in every view. Artwork stands in its room. */}
      {current && artworkStage && <div aria-hidden="true" className="room" />}
      <PlayerPicture
        surface={surface}
        shown={shown}
        autoHide={autoHide}
        hide={hide}
        wake={wake}
        panel={panel}
        queueOpen={queueOpen}
        queueBeside={queueBeside}
        closeQueue={closeQueue}
        fullscreen={fullscreen}
      />
      {osd && <PlayerStatus />}
      {osd && heardFrom && (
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
        info={info.info}
        infoToggle={info.toggle}
        onInfo={(byPointer) => {
          toggleInfo();
          if (byPointer) surface()?.focus({ preventScroll: true });
        }}
        identifyControls={setIdentifyControls}
      />
      <div className={cn("player-workspace", playerTarget && "max-sm:top-22!")}>
        <div className="player-main">
          {current && artworkStage && (
            <PlayerSummary info={info.info} infoRegion={info.region}>
              {heardFrom && <IdentifyButton key={identifyKey} playbackId={heardFrom} />}
            </PlayerSummary>
          )}
          {hasBeside && (
            <div className="player-beside">
              <PlayerBeside songs={songs} guide={guide} />
            </div>
          )}
        </div>
        {/* Up next is summoned from its button: over a picture, and over the room beside artwork, a panel at the right above
          the band, as Netflix's episodes panel; on phones it takes the artwork's place. It closes from its heading row,
          and what plays now heads the list where the player's own title is off screen: beside artwork, where the copy steps aside
          under it (wide) or it takes the artwork's place (phones). */}
        {queueOpen && (
          <aside
            data-player-queue
            aria-label="Up next"
            className={cn(
              "player-queue",
              (osd || queueBeside) &&
                "duration-150 ease-out motion-safe:animate-in fade-in-0 zoom-in-90",
            )}
            style={osd || queueBeside ? { transformOrigin: queueOrigin } : undefined}
          >
            <QueuePanel
              state={state}
              credentials={credentials}
              connected={connected}
              available={available}
              nativeHost={nativeHost}
              defaultQuality={videoQualityPreference.quality}
              run={run}
              current={artworkStage}
              onClose={queueOpen ? closeQueue : undefined}
              closeRef={queueClose}
            />
          </aside>
        )}
      </div>
      {osd && state && !queueOpen && !panel && !info.info && <NextUp state={state} run={run} />}
      {info.overPicture && <PlayerInfo region={info.region} />}
      {current && (
        <PlayerBand
          surface={surface}
          shown={shown}
          peek={peek}
          clickOpened={clickOpened}
          queueTrigger={queueTrigger}
          queueOpen={queueOpen}
          setQueueOpen={setQueueOpen}
          panel={panel}
          setPanel={(open) => {
            setPanelFor((open && player?.playbackId) || null);
            if (open) wake(true);
          }}
          fullscreen={fullscreen}
        />
      )}
    </section>
  );
}
