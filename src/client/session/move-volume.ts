import type { Action } from "../../shared/protocol";

// A step at a time, about ten a second: enough to hear it follow the finger.
const stepMs = 100;

export type VolumeMove = {
  /** While it moves only the speakers hear of it: Core saves nothing and tells no other page. */
  to: (volume: number) => void;
  /** The last one, which counts. */
  end: (volume: number) => Promise<boolean>;
  /** Taken back: the volume that every page still shows. */
  cancel: (volume: number) => void;
};

/**
 * A volume as a finger or a mouse moves it, or set at once by a key. The next step goes once the last was answered, and
 * always with the newest volume; `end` and `cancel` don't wait, since Core takes what a page sends in order. Without a
 * `deviceId` it is the one Volume of all that this window controls.
 */
export function moveVolume(
  run: (action: Action) => Promise<boolean>,
  {
    deviceId,
    isMuted,
    last,
  }: {
    deviceId?: string;
    /** Turned up it is heard again, once: Core's volume leaves Mute as it is. */
    isMuted: boolean;
    last: (volume: number) => Action;
  },
): VolumeMove {
  const on = deviceId ? { deviceId } : {};
  let newest: number | undefined,
    isStepping = false,
    hasMoved = false,
    hasUnmuted = false,
    isOver = false;
  const unmute = async (volume: number) => {
    if (!isMuted || hasUnmuted || !volume) return true;
    hasUnmuted = true;
    return run({ type: "mute", muted: false, ...on });
  };
  const step = async () => {
    isStepping = hasMoved = true;
    while (newest !== undefined && !isOver) {
      const volume = newest,
        pause = new Promise((resolve) => setTimeout(resolve, stepMs));
      newest = undefined;
      const isTaken = await run({ type: "volume", volume, ...on, moving: true });
      if (isTaken && !isOver) await unmute(volume);
      await pause;
    }
    isStepping = false;
  };
  return {
    to: (volume) => {
      newest = volume;
      if (!isStepping) void step();
    },
    end: async (volume) => {
      isOver = true;
      return (await run(last(volume))) && unmute(volume);
    },
    cancel: (volume) => {
      isOver = true;
      if (!hasMoved) return;
      if (hasUnmuted) void run({ type: "mute", muted: true, ...on });
      void run({ type: "volume", volume, ...on });
    },
  };
}
