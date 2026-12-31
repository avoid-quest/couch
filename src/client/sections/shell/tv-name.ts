import { deviceName } from "@/copy";
import { deviceId, useLocalDeviceName } from "@/session/device-id";
import { useSessionGate } from "@/session/session-context";

/** The name the TV goes by: its own device name, else its Couch's. */
export function useTvName() {
  const { state, details } = useSessionGate();
  const localName = useLocalDeviceName();
  return deviceName(
    localName ??
      state?.devices?.find((device) => device.id === deviceId())?.name ??
      state?.installationName ??
      details?.name,
  );
}
