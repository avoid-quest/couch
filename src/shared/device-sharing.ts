import { Predicate } from "effect";
export type DeviceSharing = { audio: boolean; video: boolean };
export const defaultDeviceSharing: DeviceSharing = {
  audio: false,
  video: false,
};
export const isDeviceSharing = (value: unknown): value is DeviceSharing =>
  Predicate.isObject(value) &&
  Object.keys(value).toSorted().join() === "audio,video" &&
  typeof value.audio === "boolean" &&
  typeof value.video === "boolean";
