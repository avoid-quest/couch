import { useEffect, useRef } from "react";

import type { VideoQuality } from "../../shared/providers";
import { apiSend } from "../api/client";
import { ignore } from "../ignore";
import { failed } from "../toasts";
import {
  deviceId,
  loadLocalDeviceName,
  saveLocalDeviceName,
  useLocalDeviceName,
} from "./device-id";
import type { Credentials, useSession } from "./session";

type Session = ReturnType<typeof useSession>;

export function useToldQuality({
  connected,
  command,
  quality,
}: Pick<Session, "connected" | "command"> & { quality: VideoQuality }) {
  const toldQuality = useRef<VideoQuality>("auto");
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- Core tells the other devices which quality this screen takes.
  useEffect(() => {
    if (!connected) toldQuality.current = "auto";
    else if (toldQuality.current !== quality) {
      toldQuality.current = quality;
      void command({ type: "screenQuality", quality }).catch(ignore);
    }
  }, [connected, quality, command]);
}

export function useToldName({
  connected,
  credentials,
  localHost,
  devices,
}: Pick<Session, "connected"> & {
  credentials: Credentials | null;
  localHost: boolean;
  devices: NonNullable<Session["state"]>["devices"];
}) {
  const localName = useLocalDeviceName();
  const ownName = devices?.find((item) => item.id === deviceId())?.name;
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- Core and this device's storage know the same name.
  useEffect(() => {
    if (!connected || !credentials || !ownName) return;
    const unsaved = (reason: unknown) =>
      failed("Couldn't save this device's name", reason);
    if (localHost) void loadLocalDeviceName().catch(unsaved);
    else if (!localName) void saveLocalDeviceName(ownName).catch(unsaved);
    else if (localName !== ownName)
      void apiSend(credentials, `/api/devices/${deviceId()}/name`, {
        name: localName,
      }).catch(unsaved);
  }, [connected, credentials, ownName, localName, localHost]);
}
