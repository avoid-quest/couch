import { Predicate } from "effect";

export type PlayOutput = {
  deviceId: string;
  picture?: boolean;
  sound?: boolean;
};

export const isPlayOutput = (value: unknown): value is PlayOutput =>
  Predicate.isObject(value) &&
  typeof value.deviceId === "string" &&
  [value.picture, value.sound].every(
    (channel) => channel === undefined || typeof channel === "boolean"
  );

export const tabHeader = "X-Couch-Tab";

export const ALREADY_QUEUED = "That's already in Up next.";

const channels = ({ picture, sound }: PlayOutput) =>
  picture === undefined && sound === undefined
    ? ""
    : `${picture === false ? "" : ".picture"}${sound === false ? "" : ".sound"}`;

export const playOnQuery = (on: PlayOutput[] = []) =>
  on.length
    ? `?${on.map((output) => `on=${output.deviceId}${channels(output)}`).join("&")}`
    : "";

export const isPlayOn = (on: PlayOutput[]) =>
  on.length > 0 &&
  new Set(on.map((output) => output.deviceId)).size === on.length &&
  on.every((output) => output.picture !== false || output.sound !== false);

export function parsePlayOn(values: string[]) {
  const on = values.map((value): PlayOutput => {
    const [deviceId = "", ...named] = value.split(".");
    const unknown = named.find(
      (channel) => !["picture", "sound"].includes(channel)
    );
    if (unknown !== undefined)
      throw new Error(
        `A device plays .picture, .sound or both, not .${unknown}.`
      );
    return named.length
      ? {
          deviceId,
          picture: named.includes("picture"),
          sound: named.includes("sound"),
        }
      : { deviceId };
  });
  if (on.length && !isPlayOn(on)) throw new Error("Name each device once.");
  return on;
}
