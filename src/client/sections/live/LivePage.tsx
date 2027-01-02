import { Button } from "@avoid.quest/ui";
import { FullscreenButton } from "@avoid.quest/ui/video";
import { ChevronDown } from "lucide-react";
import { useEffect, useLayoutEffect, useRef } from "react";

import { LiveClock } from "@/components/LiveClock";
import { PlaybackVolume } from "@/components/PlaybackTransport";
import { Problem } from "@/components/Problem";
import { usePlayerFullscreen } from "@/sections/now/usePlayerFullscreen";
import { SharingInPlayer } from "@/sections/share/ShareControl";
import { PlayingNow } from "@/sections/shell/PlayingNow";
import { useShell } from "@/sections/shell/shell-context";
import type { ClientSessionState } from "@/session/session";
import { useSessionGate } from "@/session/session-context";
import { useCouchHotkeys } from "@/useCouchHotkeys";

import { liveTitle } from "../../../shared/live-input";
import { ListenButton } from "./ListenButton";
import { LiveMark } from "./LiveMark";
import { useListening } from "./useListening";

export function LivePage({
  state,
  onBack,
}: {
  state: ClientSessionState;
  onBack?: () => void;
}) {
  const { connected, run, tvPresentation } = useSessionGate();
  const { leavePlayer, playerBackLabel } = useShell();
  const top = useRef<HTMLElement>(null);
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- What the app says stands under the top of this page.
  useLayoutEffect(() => {
    const root = document.documentElement.style;
    if (top.current)
      root.setProperty("--player-top", `${top.current.offsetHeight}px`);
    return () => void root.removeProperty("--player-top");
  }, []);
  const back = onBack ?? leavePlayer;
  const listening = useListening({ state, connected, run });
  const { source, isListening, word, error } = listening;
  const fullscreen = usePlayerFullscreen();
  const { exit } = fullscreen;
  const canFullscreen = fullscreen.supported && !tvPresentation;
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- The browser leaves full screen with the page.
  useEffect(() => () => void exit(), [exit]);
  useCouchHotkeys([
    {
      hotkey: "F",
      enabled: canFullscreen,
      action: () => void fullscreen.toggle(),
    },
  ]);
  if (!source) return null;
  const title = liveTitle(source),
    now = source.metadata?.description;
  const backLabel = `Back to ${playerBackLabel}`;
  return (
    <section
      data-page="Now"
      aria-label="Player"
      className="bg-background fixed inset-0 isolate flex flex-col overflow-y-auto"
    >
      <header
        ref={top}
        className="drag-region window-controls-inset bg-background sticky top-0 z-10 flex shrink-0 items-center gap-1 px-(--gutter) pt-4 pb-2"
      >
        <Button
          variant="ghost"
          size="icon"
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
            <FullscreenButton
              className="max-sm:hidden"
              fullscreen={fullscreen}
            />
          )}
        </div>
      </header>
      {/* oxlint-disable-next-line shadcn/no-arbitrary-values -- The sign is never wider than 18rem, or 8 on a phone held sideways. */}
      <div className="m-auto grid w-full max-w-4xl items-center gap-8 px-(--gutter) py-8 sm:grid-cols-[minmax(0,18rem)_minmax(0,1fr)] sm:gap-14 [@media(max-height:500px)]:grid-cols-[minmax(0,8rem)_minmax(0,1fr)] [@media(max-height:500px)]:gap-8 [@media(max-height:500px)]:py-2">
        <LiveMark className="w-full rounded-lg max-sm:mx-auto max-sm:w-3/5" />
        <div className="grid min-w-0 gap-6">
          <div className="@container grid min-w-0 gap-2">
            <h1
              title={title}
              className="text-page line-clamp-3 min-w-0 font-semibold text-balance wrap-anywhere"
            >
              {title}
            </h1>
            {now && (
              <p className="text-body text-pretty wrap-anywhere">{now}</p>
            )}
            <p className="text-body text-muted-foreground flex flex-wrap gap-x-3">
              <LiveClock startedAt={source.startedAt} />
              <output>{word}</output>
            </p>
            <Problem error={error} />
          </div>
          {isListening && (
            <div data-nav-row className="grid">
              <span
                aria-hidden="true"
                className="text-meta text-muted-foreground"
              >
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
            autoFocus={tvPresentation}
            className="max-sm:w-full sm:justify-self-start"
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
