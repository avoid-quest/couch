import { useCallback, useMemo, type RefObject } from "react";

import type {
  LiveSelection,
  LiveVideoFrameRate,
  LiveVideoQuality,
} from "../../shared/live-input";
import type { createLiveSession } from "./live";
import type { connectSharing } from "./player-connection";

type LiveSession = ReturnType<typeof createLiveSession>;

export function useSharingHere({
  ready,
  sharing,
  live,
}: {
  ready: RefObject<boolean>;
  sharing: RefObject<ReturnType<typeof connectSharing> | null>;
  live: RefObject<LiveSession | null>;
}) {
  const startLive = useCallback(
    async (selection: LiveSelection) => {
      if (!ready.current || !sharing.current)
        throw new Error("Couch isn't connected. Try again when it's back.");
      return sharing.current.start(selection);
    },
    [ready, sharing]
  );
  const liveAudioInputs = useCallback(
    async (native = false) => {
      if (!ready.current || !sharing.current)
        throw new Error("Couch isn't connected. Try again when it's back.");
      return sharing.current.audioInputs(native);
    },
    [ready, sharing]
  );
  const endLive = useCallback(
    () => sharing.current?.end() ?? Promise.resolve(),
    [sharing]
  );
  const liveSharing = useMemo(
    () => ({
      current: () => live.current?.sharing() ?? null,
      setQuality: (quality: LiveVideoQuality) =>
        live.current?.setQuality(quality) ?? Promise.resolve(),
      setFrameRate: (frameRate: LiveVideoFrameRate) =>
        live.current?.setFrameRate(frameRate) ?? Promise.resolve(),
      setMuted: (muted: boolean) => live.current?.setMuted(muted),
      setCaptureInput: (
        action: Parameters<LiveSession["setCaptureInput"]>[0]
      ) => live.current?.setCaptureInput(action) ?? Promise.resolve(),
      routes: () => live.current?.routes() ?? Promise.resolve({}),
    }),
    [live]
  );
  return { startLive, endLive, liveAudioInputs, liveSharing };
}
