import { useMutation } from "@tanstack/react-query";
import { NotSaved } from "@/components/Problem";
import { SettingsGroup, SwitchRow } from "@/components/SettingsRow";
import { othersPlayHere } from "@/copy";
import {
  localDeviceSharing,
  saveLocalDeviceSharing,
  useLocalDeviceSharing,
} from "@/session/device-id";
import { thisDevice } from "@/session/presentation";
import type { DeviceSharing } from "../../../../shared/device-sharing";

const choices: { capability: keyof DeviceSharing; label: string }[] = [
  { capability: "audio", label: "Speakers" },
  { capability: "video", label: "Screen" },
];

/** What others may use of this device. Core accepts it only from the device's own connection, never from an admin. */
export function DeviceSharingSettings() {
  const sharing = useLocalDeviceSharing();
  const saving = useMutation({
    mutationFn: ({ capability, enabled }: { capability: keyof DeviceSharing; enabled: boolean }) =>
      saveLocalDeviceSharing({ ...localDeviceSharing(), [capability]: enabled }),
  });
  return (
    <SettingsGroup
      title="Let others play here"
      description={othersPlayHere(sharing.audio || sharing.video, thisDevice())}
      data-tv-local-only
    >
      {choices.map(({ capability, label }) => (
        <SwitchRow
          key={capability}
          label={label}
          problem={saving.variables?.capability === capability && <NotSaved save={saving} />}
          checked={sharing[capability]}
          disabled={saving.isPending}
          onCheckedChange={(enabled) => saving.mutate({ capability, enabled })}
        />
      ))}
    </SettingsGroup>
  );
}
