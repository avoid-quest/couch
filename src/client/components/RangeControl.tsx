import { useEffect, useRef, useState } from "react";
import { Slider } from "@avoid.quest/ui";
import { isTvPresentation } from "@/session/presentation";

/** A level from 0 to `max` that asks as it is let go. A remote moves it 5 per press (Volume sets its own). */
export function RangeControl({
  label,
  value,
  max,
  disabled,
  onCommit,
  keyboardStep = isTvPresentation() ? 5 : 1,
}: {
  label: string;
  value: number;
  max: number;
  disabled: boolean;
  onCommit: (value: number) => Promise<boolean>;
  keyboardStep?: number;
}) {
  const [draft, setDraft] = useState<number | null>(null);
  // A focused keyboard edit keeps its target; command acceptance is not a player observation.
  const keyboard = useRef(false);
  const revision = useRef(0);
  const canceled = useRef(false);
  const pointer = useRef<number | null>(null);
  const cancel = () => {
    canceled.current = true;
    pointer.current = null;
    keyboard.current = false;
    revision.current++;
    setDraft(null);
  };
  useEffect(
    () => () => {
      revision.current++;
    },
    [],
  );
  useEffect(() => {
    if (disabled) cancel();
  }, [disabled]);
  const current = Math.max(0, Math.min(max, draft ?? value));
  const commit = (next: number) => {
    if (disabled || canceled.current) return;
    const committed = ++revision.current;
    void onCommit(Math.max(0, Math.min(max, next))).then(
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
      onValueChange={(next) => {
        if (!canceled.current) setDraft(next);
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
