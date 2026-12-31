import { deviceId } from "@/session/device-id";
import { playOnToo } from "@/session/first-minute";
import { useSessionGate } from "@/session/session-context";
import type { PlaybackSummary } from "../../../shared/protocol";

/** Puts this device into a Playback, heard: one muted before is unmuted. */
export const usePlayHereToo = () => {
  const { state, run } = useSessionGate();
  return async (playback: PlaybackSummary) => {
    const device = state?.devices?.find((item) => item.id === deviceId());
    if (!device || !(await run(playOnToo(device, playback)))) return;
    if (device.muted) await run({ type: "mute", deviceId: device.id, muted: false });
  };
};
