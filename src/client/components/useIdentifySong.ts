import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useLayoutEffect, useRef } from "react";

import type { ApiCredentials } from "@/api/client";
import { identifiedSongsQuery, identifySong } from "@/api/identified-songs";
import { errorText } from "@/error-text";
import { useStateFor } from "@/state-for";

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
  const [pending, setPending] = useStateFor(connected, () => false);
  const [result, setResult] = useStateFor<IdentifiedSong | null>(
    connected,
    () => null
  );
  const client = useQueryClient();
  const [error, setError] = useStateFor(connected, () => "");
  const trigger = useRef<HTMLButtonElement>(null);
  const cancelControl = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef(false);

  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- The focus goes back to the button once it can be pressed again.
  useLayoutEffect(() => {
    if (pending || !restoreFocus.current) return;
    restoreFocus.current = false;
    trigger.current?.focus();
  }, [pending]);
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- A song that is being recognized is given up with the page or the connection.
  useEffect(() => {
    if (!connected) return;
    return () => {
      request.current?.abort();
      request.current = null;
    };
  }, [connected]);

  async function identify() {
    if (!connected || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setPending(true);
    setResult(null);
    setError("");
    const answer = await identifySong(
      credentials,
      playbackId,
      controller.signal
    ).then(
      (found) => ({ found }),
      (reason: unknown) => ({ reason })
    );
    if (request.current !== controller) return;
    if ("found" in answer) {
      setResult(answer.found);
      void client.invalidateQueries({
        queryKey: identifiedSongsQuery(credentials).queryKey,
      });
    } else
      setError(
        answer.reason instanceof Error && answer.reason.name === "TimeoutError"
          ? "That took too long. Try again."
          : errorText(answer.reason)
      );
    restoreFocus.current = document.activeElement === cancelControl.current;
    request.current = null;
    setPending(false);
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
