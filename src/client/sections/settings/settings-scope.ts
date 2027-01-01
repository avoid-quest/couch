import { useQuery } from "@tanstack/react-query";

import { unpaired } from "@/api/client";
import { devicesQuery } from "@/api/devices";
import { deviceName } from "@/copy";
import { deviceId, useLocalDeviceName } from "@/session/device-id";
import { couchApp } from "@/session/native-context";
import { lineStart } from "@/session/play-ways";
import { thisDevice } from "@/session/presentation";
import { useSessionGate } from "@/session/session-context";

import { defaultDeviceName } from "../../../shared/devices";
import {
  settingsPages,
  type SettingPlace,
} from "../../../shared/settings-pages";

export function useSettingsScope() {
  const { identity, localHost, state, details } = useSessionGate();
  const savedName = useLocalDeviceName();
  const couch = deviceName(state?.installationName ?? details?.name);
  const host = identity ? identity.authority === "host" : localHost;
  const administrator = host || identity?.authority === "administrator";
  const device = host
    ? couch
    : (savedName ?? identity?.device?.name ?? defaultDeviceName(deviceId()));
  return { device, couch, host, administrator, known: !!identity || localHost };
}

export const pageLabel = (page: SettingPlace) => {
  if (page === "home") return "Home";
  return page === "device"
    ? lineStart(thisDevice())
    : settingsPages[page].label;
};

export function useHasTv() {
  const { details, state } = useSessionGate();
  return (
    !!details?.tvPresentation || !!state?.devices?.some((device) => device.tv)
  );
}

export function useCanOpen() {
  const { details } = useSessionGate();
  const { administrator } = useSettingsScope();
  const hasTv = useHasTv();
  return (page: SettingPlace) => {
    if (page === "network" || page.startsWith("source-")) return administrator;
    if (page === "tv")
      return (
        administrator &&
        !!(
          hasTv ||
          details?.systemAudio ||
          details?.tvModeChangeable ||
          details?.tvAppliance
        )
      );
    if (page === "updates") return administrator || !!couchApp?.updates;
    return true;
  };
}

export function useCaretakers() {
  const { credentials, connected } = useSessionGate();
  const { administrator, known } = useSettingsScope();
  const isAsking = known && !administrator && connected && !!credentials;
  const devices = useQuery({
    ...devicesQuery(credentials ?? unpaired),
    enabled: isAsking,
  });
  const names = (devices.data ?? [])
    .filter((device) => device.role !== "controller")
    .map((device) => device.name);
  if (!isAsking || !names.length) return null;
  return `${new Intl.ListFormat("en").format(names)} ${names.length > 1 ? "look" : "looks"} after this Couch. More settings are there.`;
}
