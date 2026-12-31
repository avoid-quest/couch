import { livePlayback } from "@/session/playback-controls";
import { playbackStatus, statusLine } from "@/playback-status";
import { MediaContext } from "@/components/MediaContext";
import type { ClientSessionState } from "@/session/session";
import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import { ChevronUp } from "lucide-react";
import { useRouter, type AnyRouter } from "@tanstack/react-router";
import { PlaybackGear } from "@/components/PlaybackGear";
import { UpNextTool } from "@/sections/now/UpNextTool";
import { useWhatPlays } from "@/sections/now/useWhatPlays";
import { Button } from "@avoid.quest/ui";
import { MediaArtwork } from "@/components/MediaArtwork";
import { roomStyle, useArtworkLight } from "@/components/AmbientLight";
import { PlaybackTimeline, PlaybackTransport, ToolVolume } from "@/components/PlaybackTransport";
import { focusPageControl } from "@/navigation";
import { cn } from "@/lib/utils";
import { shownPlace } from "@/components/place";
import { NoticeLine, type Shown } from "./NoticeLine";
import { LiveBar } from "@/sections/live/LiveBar";
import { DevicesButton } from "@/sections/mixer/DevicesButton";
import type { Action } from "../../../shared/protocol";
import { coverAt } from "@/cover";

// Bars at the bottom of the viewport (the shell's footer, the player band) can overlap
// for a commit during navigation, so the tallest registered one wins.
const bars = new Map<HTMLElement, number>();
function publishBars() {
  const height = Math.max(0, ...bars.values());
  if (height) document.documentElement.style.setProperty("--bottom-bar", `${height}px`);
  else document.documentElement.style.removeProperty("--bottom-bar");
}

/** Publishes --bottom-bar before paint; contentKey also measures when the shell adds/removes its playing bar. */
export function useBottomBar(
  ref: RefObject<HTMLElement | null>,
  shown = true,
  contentKey?: boolean,
) {
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element || !shown) return;
    const measure = () => {
      bars.set(element, element.offsetHeight);
      publishBars();
    };
    const observer = new ResizeObserver(([entry]) => {
      bars.set(element, Math.round(entry!.borderBoxSize[0]!.blockSize));
      publishBars();
    });
    // The border box: the player band drops its scrim's padding when Up next opens.
    observer.observe(element, { box: "border-box" });
    measure();
    return () => {
      observer.disconnect();
      bars.delete(element);
      publishBars();
    };
  }, [ref, shown, contentKey]);
}

// Stop may reveal a loading page. Its heading/other controls are provisional
// until the primary control arrives, unless the user chooses or navigates away.
function recoverPageFocus(page: HTMLElement, router: AnyRouter) {
  let provisional: Element | null = document.body;
  let restoring = false;
  const restore = () => {
    if (
      !page.isConnected ||
      (document.activeElement !== document.body && document.activeElement !== provisional)
    ) {
      stop();
      return;
    }
    restoring = true;
    focusPageControl(page);
    provisional = document.activeElement;
    restoring = false;
    if (provisional?.matches("[data-page-first]")) stop();
  };
  const observer = new MutationObserver(restore);
  const chosen = () => {
    if (!restoring) stop();
  };
  const stop = () => {
    observer.disconnect();
    clearTimeout(timer);
    unsubscribe();
    window.removeEventListener("keydown", stop, true);
    window.removeEventListener("pointerdown", stop, true);
    window.removeEventListener("focusin", chosen, true);
  };
  const timer = setTimeout(stop, 15_000);
  const unsubscribe = router.subscribe("onBeforeNavigate", stop);
  observer.observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["disabled", "inert"],
  });
  window.addEventListener("keydown", stop, true);
  window.addEventListener("pointerdown", stop, true);
  window.addEventListener("focusin", chosen, true);
  restore();
}

/** Call while a commit removes the focused control: after it, return lost focus to the
 * same page, leaving navigation and any deliberately chosen target alone. */
export function returnLostFocus(router: AnyRouter) {
  const page = document.querySelector<HTMLElement>("[data-page]");
  const location = router.state.location;
  // The player puts focus on its own picture.
  queueMicrotask(() => {
    if (
      page?.isConnected &&
      !page.matches('[data-page="Now"]') &&
      router.state.location === location &&
      document.activeElement === document.body
    )
      recoverPageFocus(page, router);
  });
}

const barPlace =
  "px-[max(.5rem,calc(var(--gutter)-1rem))] pb-[max(.5rem,env(safe-area-inset-bottom))] max-sm:pb-1.5";

/** While nothing plays, where Play goes stands alone, where the bar has its devices button. */
export function PlaceBar({
  state,
  connected,
  run,
}: {
  state: ClientSessionState;
  connected: boolean;
  run: (action: Action) => Promise<boolean>;
}) {
  return (
    <div className={cn("pointer-events-none flex justify-end", barPlace)}>
      <div className="bar-glass pointer-events-auto rounded-full! p-1" style={roomStyle(null)}>
        <DevicesButton state={state} connected={connected} run={run} />
      </div>
    </div>
  );
}

/** What plays, one row above the page (and the phone tab bar): its artwork and title open the player. */
export function NowPlayingBar({
  line,
  state,
  connected,
  run,
  onOpen,
}: {
  /** What Couch says now, which the bar opens a row for. */
  line?: Shown;
  state: ClientSessionState;
  connected: boolean;
  run: (action: Action) => Promise<boolean>;
  onOpen: () => void;
}) {
  const [menu, setMenu] = useState(false);
  const [queue, setQueue] = useState(false);
  const router = useRouter();
  // React focus events include this bar's portalled popovers and sheets.
  const focusWithin = useRef(false);
  // Stop removes the focused bar; the player hides it as it opens.
  useLayoutEffect(
    () => () => {
      if (focusWithin.current) returnLostFocus(router);
    },
    [router],
  );
  const { title, artwork, station } = useWhatPlays();
  const current = state.queue.find((entry) => entry.id === state.currentEntryId);
  // The glass takes the playing artwork's colour (docs/design.md, Glass).
  const light = useArtworkLight(coverAt(artwork.thumbnail, artwork.images, 16));
  if (!current) return null;
  // The player's words, less the title shown right above them and the plain states the transport already shows.
  // The status line says where it reconnects.
  const status = statusLine(playbackStatus(state, connected));
  // The band's zones, order and sizes: what plays, then Play/Pause, Stop and Next centred, then Volume, Devices, Up next,
  // the Playback gear, then Open player in the slot where the band has fullscreen, each at the band's target
  // (--player-target) and x; the timeline is the line along its top edge. Phones (below sm) keep Play/Pause,
  // Devices and Open player so choosing devices stays one tap away while browsing.
  const desktop = "max-sm:hidden";
  // The bar is the player's band, minimized: a capsule of tinted glass floating over the page, its corners and its
  // shadow saying it lies above whatever scrolls under it; its picture, title and controls are a mini-player's.
  return (
    <div className={barPlace}>
      <footer
        data-now-playing
        onFocusCapture={() => {
          focusWithin.current = true;
        }}
        onBlurCapture={() => {
          focusWithin.current = false;
        }}
        aria-label="Now playing"
        style={roomStyle(light)}
        className="bar-glass [--muted-foreground:rgb(255_255_255/80%)]"
      >
        <NoticeLine line={line} />
        {livePlayback(state) ? (
          <LiveBar state={state} connected={connected} run={run} onOpen={() => onOpen()} />
        ) : (
          <div
            data-bar-row
            className="relative grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-4 py-3 pr-4 pl-3 max-sm:grid-cols-[minmax(0,1fr)_auto_auto] max-sm:gap-x-0 max-sm:py-2 max-sm:pr-2 max-sm:pl-2 [&_[data-size=icon-lg]]:size-(--player-target)"
          >
            <PlaybackTimeline
              state={state}
              connected={connected}
              className="bar-timeline absolute inset-x-5 top-0 z-10 -translate-y-1/2 max-sm:inset-x-4 [&_[data-time-labels]]:hidden"
            />
            {/* Two lines beside the artwork at its own shape, as a mini-player's. The title is the control, across the whole
          line, and the artwork a pointer target for it; the line under it keeps its own links, so they sit outside the
          title's button. Those links drop their row height here and keep a 24px hit area that doesn't push the line apart. */}
            <div className="relative flex min-w-0 items-center gap-4 max-sm:gap-3 max-sm:pr-4">
              <button
                data-bar-art
                type="button"
                tabIndex={-1}
                aria-hidden="true"
                className="relative flex h-14 max-w-28 min-w-14 shrink-0 items-center justify-center overflow-hidden rounded-md shadow-[0_.375rem_1rem_rgb(0_0_0/45%)] bg-black/40 max-sm:h-12 max-sm:min-w-12 [&_img]:aspect-auto [&_img]:h-full [&_img]:w-auto [&_img]:max-w-28 [&>span]:aspect-square [&>span]:h-full [&>span]:w-auto"
                onClick={() => onOpen()}
              >
                <MediaArtwork {...artwork} />
              </button>
              <div data-bar-title className="grid min-w-0 flex-1 gap-1">
                <Button
                  variant="link"
                  className="h-auto min-h-0 w-full min-w-0 justify-start rounded-sm p-0 text-left text-(length:--text-title) leading-tight font-medium text-foreground touch:min-h-0 max-sm:text-(length:--text-body)"
                  aria-label={`Open player: ${title}`}
                  onClick={() => onOpen()}
                >
                  {/* Keep the collapsed bar compact; the player shows the whole title. */}
                  <span className="truncate" title={title}>
                    {title}
                  </span>
                </Button>
                {/* On a phone the devices button is only a sign, so the line says where it plays, or what is wrong. */}
                <div className="flex min-w-0 items-center gap-x-2 overflow-x-clip text-meta text-muted-foreground">
                  <span className={cn("truncate sm:hidden", status && "hidden")}>
                    {shownPlace(state).name}
                  </span>
                  <span className="contents max-sm:hidden">
                    {current.liveSourceId && <span className="truncate">{current.subtitle}</span>}
                    <MediaContext
                      creator={current.creator}
                      collection={current.collection}
                      radio={station}
                      className="min-w-0 shrink flex-nowrap overflow-x-clip text-meta [&_a]:-my-1 [&_a]:block [&_a]:min-h-0 [&_a]:truncate [&_a]:py-1"
                    />
                  </span>
                  <span role="status" className="min-w-0 truncate empty:hidden" title={status}>
                    {status}
                  </span>
                </div>
              </div>
            </div>
            <PlaybackTransport
              state={state}
              connected={connected}
              run={run}
              moreClassName={desktop}
            />
            <div
              data-bar-tools
              className="-mr-2.5 flex shrink-0 items-center justify-self-end gap-0.5 max-sm:gap-0"
            >
              <ToolVolume state={state} connected={connected} run={run} />
              <DevicesButton state={state} connected={connected} run={run} />
              <UpNextTool
                state={state}
                connected={connected}
                run={run}
                open={queue}
                onOpenChange={setQueue}
                className={desktop}
              />
              <PlaybackGear
                state={state}
                connected={connected}
                run={run}
                open={menu}
                onOpenChange={setMenu}
                detailsFocus={() => '[data-now-playing] button[aria-label="Options"]'}
                className={desktop}
              />
              {/* A mini-player's expand arrow, as YouTube Music's: up, into the player, unlike fullscreen's corners. */}
              <Button
                data-player-last
                variant="ghost"
                size="icon-lg"
                aria-label="Open player"
                title="Open player"
                onClick={() => onOpen()}
              >
                <ChevronUp aria-hidden="true" />
              </Button>
            </div>
          </div>
        )}
      </footer>
    </div>
  );
}
