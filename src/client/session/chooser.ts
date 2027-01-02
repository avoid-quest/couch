import { useCallback, useRef, useState } from "react";

import { useStateFor } from "@/state-for";

export function useChooser(
  couch: string,
  playbackId: string | null | undefined
) {
  const [dismissedChooser, setDismissedChooser] = useState<string | null>(null);
  const requests = useRef(0);
  const [requestedChooser, setRequestedChooser] = useStateFor<string | null>(
    `${couch} ${playbackId}`,
    (request) => (request?.startsWith(`${playbackId}:`) ? request : null)
  );
  const dismissChooser = useCallback(
    (request: string) => {
      setDismissedChooser(request);
      setRequestedChooser(null);
    },
    [setRequestedChooser]
  );
  const askWhere = useCallback(
    (playback: string | null | undefined) =>
      setRequestedChooser(`${playback}:here:${++requests.current}`),
    [setRequestedChooser]
  );
  return { dismissedChooser, dismissChooser, requestedChooser, askWhere };
}
