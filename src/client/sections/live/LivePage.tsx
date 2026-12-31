import { useEffect, useLayoutEffect, useRef } from "react";
import { ChevronDown, Maximize, Minimize } from "lucide-react";
import { Button } from "@avoid.quest/ui";
import { LiveClock } from "@/components/LiveClock";
import { PlaybackVolume } from "@/components/PlaybackTransport";
import { Problem } from "@/components/Problem";
import { titleFit, titleLength } from "@/components/Stage";
import { usePlayerFullscreen } from "@/sections/now/usePlayerFullscreen";
import { SharingInPlayer } from "@/sections/share/ShareControl";
import { PlayingNow } from "@/sections/shell/PlayingNow";
import { useShell } from "@/sections/shell/shell-context";
import { useSessionGate } from "@/session/session-context";
import type { ClientSessionState } from "@/session/session";
import { useCouchHotkeys } from "@/useCouchHotkeys";
import { liveTitle } from "../../../shared/live-input";
import { ListenButton } from "./ListenButton";
import { LiveMark } from "./LiveMark";
import { useListening } from "./useListening";

/**
 * A Live on a device that joined it, or can: its title, what plays in it now, how listening goes, one's own volume, and
 * Leave. Nobody here can pause it or turn it down for the others. While it plays only the clock's own text changes
 * (docs/live-audio.md): a phone needs its time for the sound.
 */
export function LivePage({
  state,
  onBack,
}: {
  state: ClientSessionState;
  /** In place of what opened the player. */
  onBack?: () => void;
}) {
  const { connected, run, tvPresentation } = useSessionGate();
  const { leavePlayer, playerBackLabel } = useShell();
  const top = useRef<HTMLElement>(null);
  // Couch's line stands under this row (NoticeLine), so that Back stays in reach.
  useLayoutEffect(() => {
    const root = document.documentElement.style;
    if (top.current) root.setProperty("--player-top", `${top.current.offsetHeight}px`);
    return () => void root.removeProperty("--player-top");
  }, []);
  const back = onBack ?? leavePlayer;
  const listening = useListening({ state, connected, run });
  const { source, isListening, word, error } = listening;
  const { supported, fullscreen, toggle, exit } = usePlayerFullscreen();
  const canFullscreen = supported && !tvPresentation;
  // Leaving the page, by any route, leaves the full screen it entered.
  useEffect(() => () => void exit(), [exit]);
  useCouchHotkeys([{ hotkey: "F", enabled: canFullscreen, action: toggle }]);
  if (!source) return null;
  const title = liveTitle(source),
    now = source.metadata?.description;
  const backLabel = `Back to ${playerBackLabel}`;
  return (
    <section
      data-page="Now"
      aria-label="Player"
      className="fixed inset-0 isolate flex flex-col overflow-y-auto bg-background"
    >
      <header
        ref={top}
        className="drag-region window-controls-inset sticky top-0 z-10 flex shrink-0 items-center gap-1 bg-background px-(--gutter) pt-4 pb-2"
      >
        <Button
          variant="ghost"
          size="icon-lg"
          className="-ml-2.5"
          data-back
          aria-label={backLabel}
          title={backLabel}
          onClick={back}
        >
          <ChevronDown aria-hidden="true" className="size-6" />
        </Button>
        <div className="-mr-2.5 ml-auto flex items-center gap-1">
          <SharingInPlayer />
          {canFullscreen && (
            <Button
              variant="ghost"
              size="icon-lg"
              className="max-sm:hidden"
              aria-label={fullscreen ? "Exit fullscreen" : "Enter fullscreen"}
              title={fullscreen ? "Exit fullscreen" : "Enter fullscreen"}
              onClick={() => void toggle()}
            >
              {fullscreen ? <Minimize aria-hidden="true" /> : <Maximize aria-hidden="true" />}
            </Button>
          )}
        </div>
      </header>
      <div className="m-auto grid w-full max-w-4xl items-center gap-8 px-(--gutter) py-8 sm:grid-cols-[minmax(0,18rem)_minmax(0,1fr)] sm:gap-14 [@media(max-height:500px)]:grid-cols-[minmax(0,8rem)_minmax(0,1fr)] [@media(max-height:500px)]:gap-8 [@media(max-height:500px)]:py-2">
        <LiveMark className="w-full rounded-lg max-sm:mx-auto max-sm:w-3/5" />
        <div className="grid min-w-0 gap-6">
          <div className="@container grid min-w-0 gap-2">
            <h1
              title={title}
              data-length={titleLength(title)}
              style={titleFit(title)}
              className="display-title line-clamp-3 min-w-0 pb-[.12em] text-balance"
            >
              {title}
            </h1>
            {now && <p className="text-title text-pretty wrap-anywhere">{now}</p>}
            <p className="flex flex-wrap gap-x-3 text-body text-muted-foreground">
              <LiveClock startedAt={source.startedAt} />
              <span role="status">{word}</span>
            </p>
            <Problem error={error} />
          </div>
          {isListening && (
            <div data-nav-row className="grid">
              <span aria-hidden="true" className="text-meta text-muted-foreground">
                Your volume
              </span>
              <PlaybackVolume
                state={state}
                connected={connected}
                run={run}
                showValue={false}
                className="-ml-2.5"
              />
            </div>
          )}
          <ListenButton
            listening={listening}
            size="lg"
            // A remote starts here. A laptop doesn't: its Space bar would leave the concert.
            autoFocus={tvPresentation}
            className="max-sm:w-full sm:justify-self-start"
            // The bar holds Join from there on.
            onLeft={back}
          />
          <div className="hidden gap-1 border-t pt-4 has-[[data-playing-now]]:grid">
            <h2 className="text-meta text-muted-foreground">Playing now</h2>
            <PlayingNow titled={false} />
          </div>
        </div>
      </div>
    </section>
  );
}
