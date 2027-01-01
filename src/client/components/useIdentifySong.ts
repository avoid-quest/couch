import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

import type { ApiCredentials } from "@/api/client";
import { identifiedSongsQuery, identifySong } from "@/api/identified-songs";
import { errorText } from "@/error-text";

import type { IdentifiedSong } from "../../shared/identified-song";

export function useIdentifySong({
  credentials,
  playbackId,
  connected,
}: {
  credentials: ApiCredentials;
  playbackId: string;
  connected: boolean;
}) {
  const request = useRef<AbortController | null>(null);
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<IdentifiedSong | null>(null);
  const client = useQueryClient();
  const [error, setError] = useState("");
  const trigger = useRef<HTMLButtonElement>(null);
  const cancelControl = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef(false);

  useLayoutEffect(() => {
    if (pending || !restoreFocus.current) return;
    restoreFocus.current = false;
    trigger.current?.focus();
  }, [pending]);
  useEffect(
    () => () => {
      request.current?.abort();
      request.current = null;
    },
    []
  );
  useEffect(() => {
    if (connected) return;
    request.current?.abort();
    request.current = null;
    setPending(false);
    setResult(null);
    setError("");
  }, [connected]);

  async function identify() {
    if (!connected || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setPending(true);
    setResult(null);
    setError("");
    try {
      const found = await identifySong(
        credentials,
        playbackId,
        controller.signal
      );
      if (request.current === controller && !controller.signal.aborted) {
        setResult(found);
        void client.invalidateQueries({
          queryKey: identifiedSongsQuery(credentials).queryKey,
        });
      }
    } catch (reason) {
      if (request.current !== controller || controller.signal.aborted) return;
      if (reason instanceof Error && reason.name === "TimeoutError")
        setError("That took too long. Try again.");
      else setError(errorText(reason));
    } finally {
      if (request.current === controller) {
        restoreFocus.current = document.activeElement === cancelControl.current;
        request.current = null;
        setPending(false);
      }
    }
  }
  function cancel() {
    request.current?.abort();
    request.current = null;
    restoreFocus.current = true;
    setPending(false);
  }
  function clear() {
    setResult(null);
    setError("");
    trigger.current?.focus();
  }
  return {
    identify,
    cancel,
    clear,
    pending,
    result,
    error,
    trigger,
    cancelControl,
  };
}
