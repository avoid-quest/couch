import { useState } from "react";
import { Problem } from "@/components/Problem";
import { ChoiceRow } from "@/components/ChoiceRow";
import { SettingsSection } from "@/components/SettingsRow";
import { errorText } from "@/error-text";
import { useUpdateCenter } from "@/session/update-center";
import { UpdateReview } from "@/sections/updates/UpdateReview";
import { updateBusy } from "@/sections/updates/update-presentation";
import type { UpdateChannel } from "../../../../shared/updates";
import { Advanced } from "../Advanced";
import { SettingsLayout } from "../SettingsLayout";
import { useSettingsScope } from "../settings-scope";

const updateChannels: { value: UpdateChannel; label: string }[] = [
  { value: "latest", label: "Stable" },
  { value: "preview", label: "Preview" },
];
const preview = "Preview gets new features first. Switch back anytime.";

/** Every app this viewer can update (an admin the Couch's, anyone else this one), then each one's channel. */
function UpdatesContent() {
  const { targets, setChannel, busy, checking } = useUpdateCenter();
  const { administrator } = useSettingsScope();
  const [error, setError] = useState<string | null>(null);
  const channels = targets.filter((target) => target.state);
  const run = (action: () => Promise<unknown>) => {
    setError(null);
    void action().catch((reason) => setError(errorText(reason)));
  };
  return (
    <>
      <UpdateReview targets={targets} />
      {channels.length > 0 && (
        <Advanced>
          <SettingsSection
            title={channels.length > 1 ? "Channels" : undefined}
            description={channels.length > 1 ? preview : undefined}
          >
            {channels.map(({ id, name, state }) => (
              <ChoiceRow
                key={id}
                label={channels.length > 1 ? name : "Channel"}
                description={channels.length > 1 ? undefined : preview}
                value={state?.channel ?? null}
                options={updateChannels}
                disabled={busy || checking || updateBusy(state)}
                onValueChange={(value) => run(() => setChannel(id, value))}
              />
            ))}
          </SettingsSection>
        </Advanced>
      )}
      <Problem error={error} />
      {!targets.length && administrator && (
        <p className="text-sm text-muted-foreground">Waiting for a Couch app to connect…</p>
      )}
    </>
  );
}

export function UpdatesPage() {
  return (
    <SettingsLayout section="updates">
      <UpdatesContent />
    </SettingsLayout>
  );
}
