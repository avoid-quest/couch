import type { RefObject } from "react";
import { Button } from "@avoid.quest/ui";
import { titleFit, titleLength } from "@/components/Stage";
import { useEndTime } from "@/components/PlaybackTransport";
import { useDetailNavigation } from "@/detail-navigation";
import { DevicesButton } from "@/sections/mixer/DevicesButton";
import type { ClientSessionState } from "@/session/session";
import { usePlayerCopy } from "./usePlayerCopy";
import { usePlaying } from "./usePlaying";

// Info over a picture opens on its first button, as the controls it hides would have held focus.
const focusFirstButton = (element: HTMLElement | null) => {
  element?.querySelector<HTMLElement>("button")?.focus({ preventScroll: true });
};

/** Info over a TV's picture, in the place of the controls. */
export function PlayerInfo({ region }: { region: RefObject<HTMLDivElement | null> }) {
  const detailNavigation = useDetailNavigation();
  const { state, connected, run, title, radio } = usePlaying();
  const { detailHref, byline, context } = usePlayerCopy();
  if (!state) return null;
  return (
    <div
      ref={region}
      id="player-info"
      data-player-info
      className="absolute inset-x-0 bottom-0 z-30 grid gap-3 bg-linear-to-t from-black/95 from-55% to-transparent px-(--gutter) pt-24 pb-10 duration-200 motion-safe:animate-in motion-safe:fade-in-0"
    >
      {title && (
        <h2
          data-length={titleLength(title)}
          style={titleFit(title)}
          className="display-title max-w-[62%] min-w-0 text-balance"
        >
          {title}
        </h2>
      )}
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 text-base text-muted-foreground [&_[data-media-context]]:text-base">
        {byline && <span>{byline}</span>}
        {context}
        {!radio && <PlayerEndTime state={state} className="tabular-nums" />}
      </div>
      <div ref={focusFirstButton} className="mt-2 flex gap-2">
        {detailHref && (
          <Button variant="secondary" onClick={() => detailNavigation.open(detailHref)}>
            Details
          </Button>
        )}
        <DevicesButton state={state} connected={connected} run={run} />
      </div>
    </div>
  );
}

// Clock ticks update their label without re-rendering the player, artwork and menus.
export function PlayerEndTime({
  state,
  className,
}: {
  state: ClientSessionState | null;
  className?: string;
}) {
  const ends = useEndTime(state);
  return ends ? (
    <p data-player-ends className={className}>
      {ends}
    </p>
  ) : null;
}
