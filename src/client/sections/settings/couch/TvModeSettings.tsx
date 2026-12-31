import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Problem } from "@/components/Problem";
import { apiSend, type ApiCredentials } from "@/api/client";
import { SwitchRow } from "@/components/SettingsRow";
import { Confirm } from "@/components/Confirm";

type Props = {
  credentials: ApiCredentials;
  connected: boolean;
  couch: string;
  enabled: boolean;
};

/** The Couch app's TV mode. Core asks the app to save it and restart. Where a TV launcher keeps it on, there is nothing to change. */
export function TvModeSettings({ credentials, connected, couch, enabled }: Props) {
  const [requested, setRequested] = useState<boolean | null>(null);
  const saving = useMutation({
    mutationFn: (value: boolean) =>
      apiSend(credentials, "/api/settings/tv-mode", { enabled: value }),
  });
  const busy = saving.isPending || saving.isSuccess;
  return (
    <>
      <SwitchRow
        data-tv-local-only
        label="TV mode"
        description="Fullscreen, for a remote. Changing it restarts Couch."
        checked={enabled}
        disabled={!connected || busy}
        onCheckedChange={(value) => {
          saving.reset();
          setRequested(value);
        }}
      />
      <Confirm
        data-tv-local-only
        open={requested !== null}
        busy={busy}
        title={requested ? `Restart ${couch} in TV mode?` : `Restart ${couch} in desktop mode?`}
        description="Couch will stop playback and briefly disconnect paired devices. Your library, pairing and network sharing settings stay saved."
        verb={busy ? "Restarting…" : "Restart Couch"}
        onCancel={() => setRequested(null)}
        onConfirm={() => {
          if (requested !== null) saving.mutate(requested);
        }}
      >
        <Problem what="Couldn't change TV mode." error={saving.error} />
      </Confirm>
    </>
  );
}
