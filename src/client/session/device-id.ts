import type { SendspinStorage } from "@sendspin/sendspin-js";
import { useSyncExternalStore } from "react";

import {
  defaultDeviceSharing,
  isDeviceSharing,
  type DeviceSharing,
} from "../../shared/device-sharing";
import { normalizeDeviceName } from "../../shared/devices";
import type { SessionState } from "../../shared/protocol";
import { fromSavedCouch } from "./connection";
import { couchApp } from "./native-context";

const nameKey = "couch.device-name";
const changed = "couch-device-identity";
const memory = new Map<string, string>();
const read = (key: string) => {
  const held = memory.get(key);
  if (held !== undefined) return held;
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
const write = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value);
    memory.delete(key);
  } catch {
    memory.set(key, value);
  }
};
const validName = (value: unknown) => {
  try {
    return normalizeDeviceName(value);
  } catch {
    return null;
  }
};
let name = couchApp?.deviceName ? null : validName(read(nameKey));
if (
  !couchApp &&
  typeof location !== "undefined" &&
  new URLSearchParams(location.hash.slice(1)).has("device-name")
) {
  const fragment = new URLSearchParams(location.hash.slice(1));
  const carried = fromSavedCouch && validName(fragment.get("device-name"));
  if (carried) {
    name = carried;
    write(nameKey, carried);
  }
  fragment.delete("device-name");
  history.replaceState(
    history.state,
    "",
    location.pathname + location.search + (fragment.size ? `#${fragment}` : "")
  );
}
export const deviceNameHash = () =>
  name ? `#device-name=${encodeURIComponent(name)}` : "";
const sharingKey = "couch.device-sharing";
const readSharing = (key = sharingKey): DeviceSharing => {
  try {
    const value: unknown = JSON.parse(read(key) ?? "null");
    return isDeviceSharing(value) ? value : defaultDeviceSharing;
  } catch {
    return defaultDeviceSharing;
  }
};
const pairedKey = "couch.shares-from-pairing";
const shared: DeviceSharing = { audio: true, video: true };
let sharing = couchApp?.deviceSharing ? defaultDeviceSharing : readSharing();

export const storage: SendspinStorage = { getItem: read, setItem: write };

const announce = (next: string | null) => {
  if (next !== name) {
    name = next;
    window.dispatchEvent(new Event(changed));
  }
};
export async function loadLocalDeviceName() {
  if (couchApp?.deviceName) announce(await couchApp.deviceName());
}

export const localDeviceName = () => name;

export async function saveLocalDeviceName(value: string) {
  const next = normalizeDeviceName(value);
  if (couchApp?.deviceName) await couchApp.deviceName(next);
  else write(nameKey, next);
  announce(next);
  return next;
}

const announceSharing = (next: DeviceSharing) => {
  if (next.audio !== sharing.audio || next.video !== sharing.video) {
    sharing = next;
    window.dispatchEvent(new Event(changed));
  }
};
export async function loadLocalDeviceSharing() {
  if (!couchApp?.deviceSharing) return;
  const { audio, video, chosen } = await couchApp.deviceSharing();
  announceSharing(
    chosen === false && read(pairedKey)
      ? readSharing(pairedKey)
      : { audio, video }
  );
}

export const localDeviceSharing = () => sharing;
export async function saveLocalDeviceSharing(value: DeviceSharing) {
  if (!isDeviceSharing(value))
    throw new Error("Choose which outputs to share.");
  if (couchApp?.deviceSharing) {
    const { chosen } = await couchApp.deviceSharing();
    if (chosen === false && read(pairedKey) && (value.audio || value.video))
      write(pairedKey, JSON.stringify(value));
    else await couchApp.deviceSharing(value);
  } else write(sharingKey, JSON.stringify(value));
  announceSharing(value);
}
export async function shareOncePaired() {
  if (couchApp?.deviceSharing) {
    const { chosen } = await couchApp.deviceSharing();
    if (chosen !== false) return;
    write(pairedKey, JSON.stringify(shared));
    announceSharing(shared);
  } else if (read(sharingKey) === null) await saveLocalDeviceSharing(shared);
}

export const subscribeDeviceIdentity = (listener: () => void) => {
  const update = (event: StorageEvent) => {
    const named =
        !couchApp?.deviceName && (event.key === nameKey || event.key === null),
      isShared =
        !couchApp?.deviceSharing &&
        (event.key === sharingKey || event.key === null);
    if (!named && !isShared) return;
    if (event.key === null) memory.clear();
    else memory.delete(event.key);
    if (named) name = validName(read(nameKey));
    if (isShared) sharing = readSharing();
    listener();
  };
  window.addEventListener("storage", update);
  window.addEventListener(changed, listener);
  return () => {
    window.removeEventListener("storage", update);
    window.removeEventListener(changed, listener);
  };
};
export const useLocalDeviceName = () =>
  useSyncExternalStore(subscribeDeviceIdentity, localDeviceName, () => null);
export const useLocalDeviceSharing = () =>
  useSyncExternalStore(
    subscribeDeviceIdentity,
    localDeviceSharing,
    () => defaultDeviceSharing
  );

const idKey = "couch.device-id",
  secretKey = "sendspin-identity-sk";
const knownId = () => {
  const [known, secret] = (read(idKey) ?? "").split(" ");
  return secret && secret === read(secretKey) ? known : undefined;
};
let id = knownId();
export async function loadDeviceId() {
  if (id) return;
  const { loadSendspinClientIdentity } = await import("./client-identity");
  id = loadSendspinClientIdentity(storage).clientId;
  write(idKey, `${id} ${read(secretKey)}`);
}
export function deviceId() {
  if (!id) throw new Error("The device's id isn't loaded yet.");
  return id;
}

export const showsPicture = (
  state: Pick<SessionState, "outputs"> | null | undefined
) =>
  !!state?.outputs?.some(
    (output) => output.deviceId === deviceId() && output.picture
  );
