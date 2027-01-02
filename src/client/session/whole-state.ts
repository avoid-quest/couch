import { heldOutOf } from "../../shared/live-input";
import type { PlaybackClock, SessionState } from "../../shared/protocol";
import { coreNow } from "../core-clock";
import { deviceId, localDeviceSharing } from "./device-id";
import type { ClientSessionState } from "./session";

export const mayPlayHere = (state: SessionState) => {
  const { audio, video } = localDeviceSharing();
  return state.playsOn?.deviceId === deviceId() || audio || video;
};

export const hasLiveToJoin = (state: SessionState) =>
  !!state.liveSources?.some(
    (source) =>
      source.intent === "live" &&
      source.audio &&
      heldOutOf(source) !== deviceId()
  );

export const statusHeardHere = (state: SessionState) =>
  state.playbacks?.find((playback) =>
    playback.outputs.some(
      (output) => output.deviceId === deviceId() && output.sound
    )
  )?.status ?? "idle";

export function newsForHere(
  { activity }: SessionState,
  previous: SessionState | null
) {
  if (!activity || activity.id === previous?.activity?.id) return null;
  const isSomebodyElses =
    activity.kind === "sharing-stopped" &&
    activity.actor.deviceId !== deviceId();
  const isForHere =
    activity.target === deviceId() &&
    (activity.kind === "listener-removed" || activity.kind === "list-short");
  return isSomebodyElses || isForHere ? activity.text : null;
}

export function withoutClock(whole: SessionState): {
  state: ClientSessionState;
  clock: PlaybackClock;
} {
  const { position, duration, ...steady } = whole.player;
  const isMoving = steady.status === "playing" && !steady.buffering;
  return {
    state: { ...whole, player: steady },
    clock: {
      playbackId: steady.playbackId,
      position,
      duration,
      at: whole.positionAt ?? coreNow(),
      rate: isMoving ? (steady.speed ?? 1) : 0,
    },
  };
}

const isNumber = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value);
export const isClock = (message: {
  playbackId: unknown;
  position: unknown;
  duration: unknown;
  at: unknown;
  rate: unknown;
}) =>
  (message.playbackId === null || typeof message.playbackId === "string") &&
  isNumber(message.position) &&
  (message.duration === null || isNumber(message.duration)) &&
  isNumber(message.at) &&
  isNumber(message.rate);
