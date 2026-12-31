import { useContext, useEffect, useRef, useState } from "react";
import { Slider } from "@avoid.quest/ui";
import { SessionGateContext } from "@/session/gate-context";
import type { VolumeMove } from "@/session/move-volume";
import { isTvPresentation } from "@/session/presentation";

/**
 * A volume from 0 to `max`. It plays while a finger or a mouse moves it, and counts as it is let go; Escape, or a finger
 * that the system takes away, takes it back. A remote moves it 5 per press (Volume sets its own).
 */
export function RangeControl({
  label,
  value,
  max,
  disabled,
  playback,
  begin,
  keyboardStep = isTvPresentation() ? 5 : 1,
}: {
  label: string;
  value: number;
  max: number;
  disabled: boolean;
  /** Whose Volume it is where that is everything one playback plays on; a device's own names its device. */
  playback?: string | null;
  begin: () => VolumeMove;
  keyboardStep?: number;
}) {
  const gate = useContext(SessionGateContext);
  const [draft, setDraft] = useState<number | null>(null);
  // A focused keyboard edit keeps its target; command acceptance is not a player observation.
  const keyboard = useRef(false);
  const revision = useRef(0);
  const canceled = useRef(false);
  const pointer = useRef<number | null>(null);
  const move = useRef<VolumeMove | null>(null);
  // What Core says, which the slider doesn't show while it moves.
  const saved = useRef(value);
  saved.current = value;
  const cancel = () => {
    // Without a device it is for what this window controls, by now maybe another playback: that one keeps its own.
    const now = playback === undefined ? null : gate?.readObservation();
    move.current?.cancel(now && now.playback !== playback ? now.player.volume : saved.current);
    move.current = null;
    canceled.current = true;
    pointer.current = null;
    keyboard.current = false;
    revision.current++;
    setDraft(null);
  };
  // A slider or a page that goes away in the middle never tells the last one, so it takes the move back.
  useEffect(() => {
    window.addEventListener("pagehide", cancel);
    return () => {
      window.removeEventListener("pagehide", cancel);
      cancel();
    };
  }, [playback]);
  useEffect(() => {
    if (disabled) cancel();
  }, [disabled]);
  const current = Math.max(0, Math.min(max, draft ?? value));
  const commit = (next: number) => {
    if (disabled || canceled.current) return;
    const committed = ++revision.current;
    const { end } = move.current ?? begin();
    move.current = null;
    void end(Math.max(0, Math.min(max, next))).then(
      (accepted) => {
        if (committed === revision.current && (!accepted || !keyboard.current)) setDraft(null);
      },
      () => {
        if (committed === revision.current) setDraft(null);
      },
    );
  };
  return (
    <Slider
      aria-label={label}
      aria-valuetext={`${Math.round(current)} percent`}
      // Only the slider's inner control answers a press, so it takes the full height too. A finger moving up or down
      // there scrolls the panel, which the kit's own touch-none would turn into a level.
      className="flex items-center *:min-h-[inherit] *:touch-pan-y touch:min-h-11"
      max={Math.max(1, max)}
      value={current}
      disabled={disabled}
      onValueChange={(next, { reason }) => {
        if (canceled.current) return;
        setDraft(next);
        // Not where it is only pressed: a finger there may be about to scroll.
        if (reason === "drag") (move.current ??= begin()).to(next);
      }}
      onValueCommitted={commit}
      onKeyDownCapture={(event) => {
        if (disabled) return;
        if (event.key === "Escape") {
          // Only a drag is given up: what a key set is already sent, so there Escape closes the panel at once.
          if (pointer.current !== null) {
            event.preventDefault();
            event.stopPropagation();
            cancel();
          }
          return;
        }
        canceled.current = false;
        if (/^(Arrow|Page|Home$|End$)/.test(event.key)) keyboard.current = true;
        if (keyboardStep !== 1 && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
          event.preventDefault();
          event.stopPropagation();
          const step = event.key === "ArrowLeft" ? -keyboardStep : keyboardStep;
          const next = Math.max(0, Math.min(max, current + step));
          setDraft(next);
          commit(next);
        }
      }}
      onPointerDownCapture={(event) => {
        if (disabled || event.button !== 0) return;
        canceled.current = false;
        pointer.current = event.pointerId;
        keyboard.current = false;
        revision.current++;
      }}
      onPointerUp={() => {
        pointer.current = null;
      }}
      onLostPointerCapture={() => {
        if (pointer.current !== null) cancel();
      }}
      onBlur={cancel}
      onPointerCancel={cancel}
    />
  );
}
