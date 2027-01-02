import { Predicate } from "effect";

import { deviceName } from "./copy";
import { deviceId } from "./session/device-id";
import type { ClientSessionState } from "./session/session";

// oxlint-disable-next-line complexity -- A plain list: each thing that the player can be, and what Couch says then.
export function playbackStatus(
  state: ClientSessionState | null | undefined,
  connected: boolean,
  now = Date.now()
) {
  if (!connected)
    return {
      label: "Offline",
      detail: `Reconnecting to ${deviceName(state?.installationName)}…`,
      busy: true,
    };
  const player = state?.player;
  if (!player)
    return {
      label: "Connecting…",
      detail: "Asking Couch what plays.",
      busy: true,
    };
  if (player.status === "unavailable")
    return {
      label: "Can't play",
      detail:
        player.error ||
        "The device playing this doesn't answer. Choose another device.",
      busy: false,
    };
  if (player.status === "error")
    return {
      label: "Can't play",
      detail: player.error || "Try again, or play something else.",
      busy: false,
    };
  if (player.status === "loading") {
    const retry = state?.radioRetry;
    if (Predicate.isNotNullish(retry?.retryAt))
      return {
        label: "Reconnecting…",
        detail: `Trying again in ${Math.max(0, Math.ceil((retry.retryAt - now) / 1000))} s (${retry.attempt} of ${retry.maximum}).`,
        busy: true,
      };
    return {
      label: player.buffering ? "Buffering…" : "Loading…",
      detail: "",
      busy: true,
    };
  }
  if (player.status === "ended")
    return state?.autoplay?.enabled && state.autoplay.pending
      ? { label: "Finding the next item…", detail: "", busy: true }
      : { label: "Finished", detail: "Replay to play it again.", busy: false };
  if (player.status === "paused" && player.error) {
    const shared = state.queue.find(
      (entry) => entry.id === state.currentEntryId
    )?.liveSourceId;
    return {
      label: "Paused",
      detail: player.error,
      busy: false,
      ...(state.outputs?.length === 0 && !shared && { quiet: true }),
    };
  }
  const here = state?.outputs?.find(
    (output) => output.deviceId === deviceId()
  )?.error;
  if (player.status === "playing" && here)
    return { label: "Can't play here", detail: here, busy: false };
  return {
    label:
      player.status === "paused"
        ? "Paused"
        : player.status === "playing"
          ? "Playing"
          : "Ready to play",
    detail: "",
    busy: false,
    quiet: true,
  };
}

export function whyParts(why: string): [what: string, then?: string] {
  const { what, then } =
    /^(?<what>.+?[.!?])\s+(?<then>.+)$/su.exec(why)?.groups ?? {};
  return [(what ?? why).replace(/\.$/u, ""), then];
}
export const statusLine = ({
  label,
  detail,
  quiet,
}: ReturnType<typeof playbackStatus>) =>
  quiet
    ? ""
    : label.startsWith("Can't play") && detail
      ? whyParts(detail)[0]
      : label;

const sounding = (
  state: ClientSessionState | null | undefined,
  connected: boolean
) =>
  connected && state?.player?.status === "playing" && !state.player.buffering;

const address = (source: string) => source.replace(/^web:/u, "");

export function levelOf(
  state: ClientSessionState | null | undefined,
  connected: boolean,
  sources: readonly (string | undefined)[]
) {
  const current = state?.queue?.find(
    (entry) => entry.id === state.currentEntryId
  );
  if (
    !current ||
    !sources.some(
      (source) => source && address(source) === address(current.source)
    )
  )
    return null;
  return sounding(state, connected) ? "moving" : "flat";
}
