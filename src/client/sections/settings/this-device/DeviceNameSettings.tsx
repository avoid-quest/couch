import { deviceId, saveLocalDeviceName, useLocalDeviceName } from "@/session/device-id";
import { useSessionGate } from "@/session/session-context";
import { defaultDeviceName } from "../../../../shared/devices";
import { SavedField } from "../SavedField";

export function DeviceNameSettings() {
  const savedName = useLocalDeviceName();
  const { localHost, state } = useSessionGate();
  return (
    <SavedField
      id="local-device-name"
      data-remote-field="device-name"
      label="Name"
      description={localHost ? "Also this Couch's name on every device." : undefined}
      // An unnamed host shows the name every other device sees rather than a random one.
      value={savedName ?? (localHost ? "" : defaultDeviceName(deviceId()))}
      placeholder={localHost ? state?.installationName : undefined}
      onSave={saveLocalDeviceName}
    />
  );
}
