import { useEffect, useRef, useState } from "react";
import { deviceId } from "@/session/device-id";
import { playbackControls } from "@/session/playback-controls";
import type { ClientSessionState } from "@/session/session";
import { joinHere } from "@/sections/share/share";
import { onBlocked } from "@/session/tap-to-hear";
import type { Action, ReceiverState } from "../../../shared/protocol";
import { heldOutOf } from "../../../shared/live-input";

export const listeningWords = {
  reconnecting: "Reconnecting…",
  joining: "Joining…",
  waiting: "Waiting for sound",
  listening: "Listening",
};
/**
 * How listening goes on this device. A Live plays before anybody has its sound, so this device's own output says when
 * it joined; and a browser may hold the sound back until somebody touches the page.
 */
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
  return player.status === "playing" && !player.buffering ? "listening" : "waiting";
}

/** This device in the Live its window looks at: whether it listens, in one word how that goes, and Join or Leave. */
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
  useEffect(() => onBlocked(setIsBlocked), []);
  const playback = state.playbacks?.find((item) => item.id === state.playback);
  const source = state.liveSources?.find((item) => item.id === playback?.liveSourceId);
  const { playbackId, error: failure } = state.player;
  const isListening = playbackControls(state).leave;
  const output = state.outputs?.find((item) => item.deviceId === deviceId());
  const error = isListening ? output?.error || failure : null;
  /** Leaving never pauses or stops it for the others. It answers whether Couch did it, and says itself why not. */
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
      listeningNow({ player: state.player, receiver: output?.state, connected, isBlocked })
    ];
  };
  return {
    source,
    isListening,
    word: word(),
    error,
    // Whoever shares this computer's sound hears it anyway.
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
