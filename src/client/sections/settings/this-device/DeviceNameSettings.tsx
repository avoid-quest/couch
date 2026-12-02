import { useState, type FormEvent } from "react";
import { useMutation } from "@tanstack/react-query";
import { SettingsRow } from "@/components/SettingsRow";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Input } from "@/components/ui/input";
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
  // The name saves when you leave the field or press Enter; an empty or unchanged one goes back to the saved name.
  function save() {
    const next = draft?.trim();
    if (!next || next === savedName) setDraft(null);
    else if (!saving.isPending) saving.mutate(next);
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
      >
        <form
          className="flex w-full"
          onSubmit={(event: FormEvent) => {
            event.preventDefault();
            save();
          }}
        >
          <Input
            data-remote-field="device-name"
            id="local-device-name"
            className="min-w-0 flex-1 sm:w-64"
            value={name}
            placeholder={localHost ? state?.installationName : undefined}
            onChange={(event) => setDraft(event.target.value)}
            onBlur={save}
            onKeyDown={(event) => {
              if (event.key !== "Escape" || draft === null) return;
              event.preventDefault();
              event.stopPropagation();
              setDraft(null);
            }}
            maxLength={60}
            enterKeyHint="done"
            readOnly={saving.isPending}
          />
        </form>
      </SettingsRow>
      {saving.error && (
        <Alert variant="destructive">
          <AlertDescription>{saving.error.message || "Couldn't save the name."}</AlertDescription>
        </Alert>
      )}
    </>
  );
}
