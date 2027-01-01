import {
  useContext,
  useEffect,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import { AudioSlider } from "@avoid.quest/ui";
import { sliders } from "@/navigation";
import { SessionGateContext } from "@/session/gate-context";
import type { VolumeMove } from "@/session/move-volume";
import { isTvPresentation } from "@/session/presentation";

const clamp = (volume: number) => Math.max(0, Math.min(100, Math.round(volume)));
const steps: Record<string, number> = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 };
const isInSlider = ({ target }: { target: EventTarget }) =>
  target instanceof Element && !!target.closest(`${sliders}, [data-slot="slider"]`);

/**
 * A volume from 0 to 100 while the shared slider moves it. It plays while a finger or a mouse drags it, and counts as it is
 * let go; the slider says when a drag is taken back. Put `keys` on the slider or on what holds it.
 */
export function useVolume({
  value,
  disabled,
  playback,
  step,
  begin,
}: {
  value: number;
  disabled: boolean;
  /** Whose Volume it is where that is everything one playback plays on; a device's own names its device. */
  playback?: string | null;
  /** How far an arrow key goes. */
  step: number;
  begin: () => VolumeMove;
}) {
  const gate = useContext(SessionGateContext);
  const [draft, setDraft] = useState<number | null>(null);
  // A focused keyboard edit keeps its target; command acceptance is not a player observation.
  const isByKey = useRef(false);
  const revision = useRef(0);
  const hasMoved = useRef(false);
  const isMoving = useRef(false);
  const move = useRef<VolumeMove | null>(null);
  // What Core says, which the slider doesn't show while it moves.
  const saved = useRef(value);
  saved.current = value;
  const shown = clamp(draft ?? value);
  const cancel = () => {
    // Without a device it is for what this window controls, by now maybe another playback: that one keeps its own.
    const now = playback === undefined ? null : gate?.readObservation();
    move.current?.cancel(now && now.playback !== playback ? now.player.volume : saved.current);
    move.current = null;
    isMoving.current = false;
    isByKey.current = false;
    revision.current++;
    setDraft(null);
  };
  const commit = (next: number) => {
    const committed = ++revision.current;
    const { end } = move.current ?? begin();
    move.current = null;
    isMoving.current = false;
    void end(clamp(next)).then(
      (accepted) => {
        if (committed === revision.current && (!accepted || !isByKey.current)) setDraft(null);
      },
      () => {
        if (committed === revision.current) setDraft(null);
      },
    );
  };
  const change = (next: number) => {
    isMoving.current = true;
    setDraft(clamp(next));
    // Not where it is only pressed: a finger there may be about to scroll.
    if (!hasMoved.current) return;
    const current = (move.current ??= begin());
    // The slider tells the volume from before, and then that the drag is taken back: that one isn't a step.
    queueMicrotask(() => {
      if (move.current === current) current.to(clamp(next));
    });
  };
  // A page that goes away in the middle never tells the last one, so it takes the move back.
  useEffect(() => {
    window.addEventListener("pagehide", cancel);
    return () => window.removeEventListener("pagehide", cancel);
  }, [playback]);
  useEffect(() => {
    if (disabled) cancel();
  }, [disabled]);
  return {
    shown,
    /** Somebody moves it now, and it isn't what Core says. */
    isDraft: draft !== null,
    /** Whether what the slider tells comes from moving it. */
    isMoving: () => isMoving.current,
    change,
    commit,
    cancel,
    keys: {
      onPointerDownCapture: (event: PointerEvent) => {
        if (disabled || event.button !== 0 || !isInSlider(event)) return;
        hasMoved.current = false;
        isByKey.current = false;
        revision.current++;
      },
      onPointerMoveCapture: () => void (hasMoved.current = true),
      onKeyDownCapture: (event: KeyboardEvent) => {
        if (disabled || !isInSlider(event)) return;
        if (/^(Arrow|Page|Home$|End$)/.test(event.key)) {
          isByKey.current = true;
          hasMoved.current = false;
        }
        const way = steps[event.key];
        if (way === undefined) return;
        event.preventDefault();
        event.stopPropagation();
        const next = clamp(shown + way * step);
        setDraft(next);
        commit(next);
      },
      onBlur: (event: FocusEvent) => {
        if (!move.current && isInSlider(event)) cancel();
      },
    },
  };
}

/** One device's volume, without its Mute. A remote moves it 5 per press. */
export function RangeControl({
  label,
  value,
  disabled,
  begin,
}: {
  label: string;
  value: number;
  disabled: boolean;
  begin: () => VolumeMove;
}) {
  const { shown, change, commit, cancel, keys } = useVolume({
    value,
    disabled,
    step: isTvPresentation() ? 5 : 1,
    begin,
  });
  return (
    <AudioSlider
      {...keys}
      aria-label={label}
      aria-valuetext={`${shown} percent`}
      wheelStep={1}
      value={[shown]}
      disabled={disabled}
      onValueChange={([next = 0]) => change(next)}
      onValueCommit={([next = 0]) => commit(next)}
      onValueCancel={cancel}
    />
  );
}
