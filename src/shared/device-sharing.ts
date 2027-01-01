import { Predicate } from "effect";
export type DeviceSharing = { audio: boolean; video: boolean };
export const defaultDeviceSharing: DeviceSharing = {
  audio: false,
  video: false,
};
export const isDeviceSharing = (value: unknown): value is DeviceSharing =>
  Predicate.isObject(value) &&
  Object.keys(value).sort().join() === "audio,video" &&
  typeof (value as DeviceSharing).audio === "boolean" &&
  typeof (value as DeviceSharing).video === "boolean";
