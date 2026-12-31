/** A Device an explicit Play names, and what it plays there: without picture and sound, all it may. */
export type PlayOutput = { deviceId: string; picture?: boolean; sound?: boolean };

/** Which window a REST request comes from (PlaybackActor.tab). */
export const tabHeader = "X-Couch-Tab";

/** Core's answer to an entry that is in Up next by its own id. */
export const ALREADY_QUEUED = "That's already in Up next.";

const channels = ({ picture, sound }: PlayOutput) =>
  picture === undefined && sound === undefined
    ? ""
    : `${picture === false ? "" : ".picture"}${sound === false ? "" : ".sound"}`;

/** Play on for a REST play request: `?on=` names each Device, with `.picture`, `.sound` or both to say what it plays. */
export const playOnQuery = (on: PlayOutput[] = []) =>
  on.length ? `?${on.map((output) => `on=${output.deviceId}${channels(output)}`).join("&")}` : "";

/** Each Device once, playing something. */
export const isPlayOn = (on: PlayOutput[]) =>
  on.length > 0 &&
  new Set(on.map((output) => output.deviceId)).size === on.length &&
  on.every((output) => output.picture !== false || output.sound !== false);

/** Reads what playOnQuery wrote; throws what is wrong with it. */
export function parsePlayOn(values: string[]) {
  const on = values.map((value): PlayOutput => {
    const [deviceId = "", ...named] = value.split(".");
    const unknown = named.find((channel) => !["picture", "sound"].includes(channel));
    if (unknown !== undefined)
      throw new Error(`A device plays .picture, .sound or both, not .${unknown}.`);
    return named.length
      ? { deviceId, picture: named.includes("picture"), sound: named.includes("sound") }
      : { deviceId };
  });
  if (on.length && !isPlayOn(on)) throw new Error("Name each device once.");
  return on;
}
