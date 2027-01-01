import { useEffect, useRef, useState } from "react";

import { joinHere } from "@/sections/share/share";
import { deviceId } from "@/session/device-id";
import { playbackControls } from "@/session/playback-controls";
import type { ClientSessionState } from "@/session/session";
import { onBlocked } from "@/session/tap-to-hear";

import { heldOutOf } from "../../../shared/live-input";
import type { Action, ReceiverState } from "../../../shared/protocol";

export const listeningWords = {
  reconnecting: "Reconnecting…",
  joining: "Joining…",
  waiting: "Waiting for sound",
  listening: "Listening",
};
export function listeningNow({
  player,
  receiver,
  connected,
  isBlocked,
}: {
  player: Pick<ClientSessionState["player"], "status" | "buffering">;
  receiver?: ReceiverState;
  connected: boolean;
  isBlocked: boolean;
}): keyof typeof listeningWords {
  if (!connected) return "reconnecting";
  if (receiver === "joining") return "joining";
  if (isBlocked) return "waiting";
  return player.status === "playing" && !player.buffering
    ? "listening"
    : "waiting";
}

export function useListening({
  state,
  connected,
  run,
}: {
  state: ClientSessionState;
  connected: boolean;
  run: (action: Action) => Promise<boolean>;
}) {
  const [isPending, setIsPending] = useState(false);
  const isBusy = useRef(false);
  const [isBlocked, setIsBlocked] = useState(false);
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- The browser says when it lets no sound out.
  useEffect(() => onBlocked(setIsBlocked), []);
  const playback = state.playbacks?.find((item) => item.id === state.playback);
  const source = state.liveSources?.find(
    (item) => item.id === playback?.liveSourceId
  );
  const { playbackId, error: failure } = state.player;
  const isListening = playbackControls(state).leave;
  const output = state.outputs?.find((item) => item.deviceId === deviceId());
  const error = isListening ? output?.error || failure : null;
  const press = async () => {
    if (isBusy.current || !source || (isListening && !playbackId)) return false;
    isBusy.current = true;
    setIsPending(true);
    const isDone = await (isListening && playbackId
      ? run({ type: "leave", playbackId })
      : joinHere(run, state, source));
    isBusy.current = false;
    setIsPending(false);
    return isDone;
  };
  const word = () => {
    if (isPending) return isListening ? "Leaving…" : listeningWords.joining;
    if (!isListening || error) return "";
    return listeningWords[
      listeningNow({
        player: state.player,
        receiver: output?.state,
        connected,
        isBlocked,
      })
    ];
  };
  return {
    source,
    isListening,
    word: word(),
    error,
    button: source &&
      heldOutOf(source) !== deviceId() && {
        label: isListening ? "Leave" : "Join",
        isPending,
        disabled: !connected || (isListening && !playbackId),
        press,
      },
  };
}
export type Listening = ReturnType<typeof useListening>;
