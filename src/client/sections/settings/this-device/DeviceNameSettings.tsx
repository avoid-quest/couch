import { useState, type FormEvent } from "react";
import { useMutation } from "@tanstack/react-query";
import { Problem } from "@/components/Problem";
import { SettingsRow } from "@/components/SettingsRow";
import { Button, Input } from "@avoid.quest/ui";
import { deviceId, saveLocalDeviceName, useLocalDeviceName } from "@/session/device-id";
import { useSessionGate } from "@/session/session-context";
import { defaultDeviceName } from "../../../../shared/devices";

export function DeviceNameSettings() {
  const savedName = useLocalDeviceName();
  const { localHost, state } = useSessionGate();
  const [draft, setDraft] = useState<string | null>(null);
  // An unnamed host shows the name every other device sees rather than a random one.
  const name = draft ?? savedName ?? (localHost ? "" : defaultDeviceName(deviceId()));
  const saving = useMutation({ mutationFn: saveLocalDeviceName, onSuccess: () => setDraft(null) });
  function save(event: FormEvent) {
    event.preventDefault();
    if (!saving.isPending) saving.mutate(name.trim());
  }
  return (
    <>
      <SettingsRow
        label="Name"
        htmlFor="local-device-name"
        description={
          localHost
            ? "Also this Couch's name on every device."
            : "Used with every Couch this device joins."
        }
        problem={
          <Problem
            id="local-device-name-problem"
            what="Couldn't save the name."
            error={saving.error}
          />
        }
      >
        <form className="flex w-full flex-wrap items-center gap-2" onSubmit={save}>
          <Input
            data-remote-field="device-name"
            id="local-device-name"
            className="min-w-0 flex-1"
            value={name}
            placeholder={localHost ? state?.installationName : undefined}
            onChange={(event) => setDraft(event.target.value)}
            maxLength={60}
            required
            disabled={saving.isPending}
            aria-invalid={saving.isError}
            aria-describedby={saving.isError ? "local-device-name-problem" : undefined}
          />
          <Button
            type="submit"
            variant="outline"
            disabled={saving.isPending || !name.trim() || name.trim() === savedName}
          >
            {saving.isPending ? "Saving…" : "Save"}
          </Button>
        </form>
      </SettingsRow>
    </>
  );
}
