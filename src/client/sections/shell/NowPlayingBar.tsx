import { livePlayback } from "@/session/playback-controls";
import { playbackStatus, statusLine } from "@/playback-status";
import { MediaContext } from "@/components/MediaContext";
import type { ClientSessionState } from "@/session/session";
import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import { useRouter, type AnyRouter } from "@tanstack/react-router";
import { PlaybackGear } from "@/components/PlaybackGear";
import { UpNextTool } from "@/sections/now/UpNextTool";
import { useWhatPlays } from "@/sections/now/useWhatPlays";
import { MediaArtwork } from "@/components/MediaArtwork";
import { PlaybackTimeline, PlaybackTransport, ToolVolume } from "@/components/PlaybackTransport";
import { focusPageControl } from "@/navigation";
import { cn } from "@/lib/utils";
import { shownPlace } from "@/components/place";
import { NoticeLine, type Shown } from "./NoticeLine";
import { LiveBar } from "@/sections/live/LiveBar";
import { DevicesButton } from "@/sections/mixer/DevicesButton";
import type { Action } from "../../../shared/protocol";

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
    <div className="pointer-events-none flex justify-end">
      <div className="glass pointer-events-auto">
        <DevicesButton state={state} connected={connected} run={run} />
      </div>
    </div>
  );
}

/** Bar: what plays, floating over the page. Its picture and title open the player; its lower edge is the time. */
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
  if (!current) return null;
  // The player's words, less the title shown right above them and the plain states the transport already shows.
  // The status line says where it reconnects.
  const status = statusLine(playbackStatus(state, connected));
  // A phone keeps what one reaches for: what plays, where, and Pause. The rest is on the player, a press on the title away.
  const desktop = "max-sm:hidden";
  return (
    <footer
      data-now-playing
      onFocusCapture={() => {
        focusWithin.current = true;
      }}
      onBlurCapture={() => {
        focusWithin.current = false;
      }}
      aria-label="Now playing"
      className="bar glass"
    >
      <NoticeLine line={line} />
      {livePlayback(state) ? (
        <LiveBar state={state} connected={connected} run={run} onOpen={() => onOpen()} />
      ) : (
        <div data-bar-row>
          {/* The title is the control, across the whole line, and the picture a pointer's target for it; the line under it keeps
          its own links, so they sit outside the title's button. */}
          <div className="flex min-w-0 items-center gap-4 max-sm:gap-3">
            <button
              data-bar-art
              type="button"
              tabIndex={-1}
              aria-hidden="true"
              onClick={() => onOpen()}
            >
              <MediaArtwork {...artwork} />
            </button>
            <div data-bar-title className="min-w-0 flex-1">
              <button
                type="button"
                className="block max-w-full cursor-pointer truncate text-left text-body"
                aria-label={`Open player: ${title}`}
                title={title}
                onClick={() => onOpen()}
              >
                {title}
              </button>
              {/* On a phone the devices button is only a sign, so the line says where it plays, or what is wrong. */}
              <div className="flex min-w-0 items-center gap-x-2 overflow-x-clip text-meta text-soft">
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
          <div data-bar-tools>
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
          </div>
          <PlaybackTimeline
            state={state}
            connected={connected}
            labels={false}
            className="bar-timeline"
          />
        </div>
      )}
    </footer>
  );
}
