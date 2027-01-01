import { useState } from "react";

import { ChoiceRow } from "@/components/ChoiceRow";
import { Problem } from "@/components/Problem";
import { SettingsSection } from "@/components/SettingsRow";
import { errorText } from "@/error-text";
import { updateBusy } from "@/sections/updates/update-presentation";
import { UpdateReview } from "@/sections/updates/UpdateReview";
import { useUpdateCenter } from "@/session/update-center";

import type { UpdateChannel } from "../../../../shared/updates";
import { Advanced } from "../Advanced";
import { useSettingsScope } from "../settings-scope";
import { SettingsLayout } from "../SettingsLayout";

const updateChannels: { value: UpdateChannel; label: string }[] = [
  { value: "latest", label: "Stable" },
  { value: "preview", label: "Preview" },
];
const preview = "Preview gets new features first. Switch back anytime.";

function UpdatesContent() {
  const { targets, setChannel, busy, checking } = useUpdateCenter();
  const { administrator } = useSettingsScope();
  const [error, setError] = useState<string | null>(null);
  const channels = targets.filter((target) => target.state);
  const run = (action: () => Promise<unknown>) => {
    setError(null);
    void action().catch((reason: unknown) => setError(errorText(reason)));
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
        <p className="text-muted-foreground text-sm">
          Waiting for a Couch app to connect…
        </p>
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
