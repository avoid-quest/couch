/** A Device an explicit Play names, and what it plays there: without picture and sound, all it may. */
export type PlayOutput = { deviceId: string; picture?: boolean; sound?: boolean };

const only = ({ picture, sound }: PlayOutput) =>
  picture === false ? ".sound" : sound === false ? ".picture" : "";

/** Play on for a REST play request: `?on=` names each Device, with `.picture` or `.sound` for just that. */
export const playOnQuery = (on: PlayOutput[] = []) =>
  on.length ? `?${on.map((output) => `on=${output.deviceId}${only(output)}`).join("&")}` : "";

export const parsePlayOn = (on: string[]) =>
  on.map((value): PlayOutput => {
    const [deviceId = "", channel] = value.split(".");
    return {
      deviceId,
      ...(channel === "picture" ? { sound: false } : {}),
      ...(channel === "sound" ? { picture: false } : {}),
    };
  });

/** Each Device once, playing something. */
export const isPlayOn = (on: PlayOutput[]) =>
  on.length > 0 &&
  new Set(on.map((output) => output.deviceId)).size === on.length &&
  on.every((output) => output.picture !== false || output.sound !== false);
