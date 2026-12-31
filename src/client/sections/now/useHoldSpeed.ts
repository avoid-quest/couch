import { useEffect, useRef, useState } from "react";
import { useKeyHold } from "@tanstack/react-hotkeys";
import { useCouchPlayer } from "@/components/CouchPlayer";
import { startHold } from "@/hold";
import type { Action } from "../../../shared/protocol";

type Press = { touch?: { x: number; y: number }; end: (tap?: boolean) => void };

/** Space or a finger held plays at 2× until it lets go; a short press of Space pauses. */
export function useHoldSpeed({
  playbackId,
  enabled,
  touchGestures,
  run,
  onPress,
}: {
  playbackId: string | null | undefined;
  enabled: boolean;
  touchGestures: boolean;
  run: (action: Action) => Promise<boolean>;
  onPress: () => void;
}) {
  const transport = useCouchPlayer();
  const canHold = enabled && !!playbackId;
  const press = useRef<Press | null>(null);
  const spaceDown = useKeyHold("Space");
  const [holdState, setHoldState] = useState<"pending" | "fast" | null>(null);
  function begin(touch?: { x: number; y: number }) {
    if (!canHold || press.current) return;
    onPress();
    setHoldState("pending");
    const timer = startHold(() => {
      setHoldState("fast");
      void run({ type: "holdSpeed", playbackId, held: true });
    });
    press.current = {
      touch,
      end(tap) {
        press.current = null;
        setHoldState(null);
        if (timer.release()) {
          if (tap) transport.state.pause();
        } else {
          void run({ type: "holdSpeed", playbackId, held: false });
        }
      },
    };
  }
  useEffect(() => {
    if (holdState && !spaceDown && !press.current?.touch) press.current?.end(document.hasFocus());
  }, [spaceDown, holdState]);
  useEffect(() => () => press.current?.end(), [canHold, playbackId, touchGestures]);
  return { canHold, begin, press, isFast: holdState === "fast" };
}
