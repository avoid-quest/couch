import { useState } from "react";
import { Problem } from "@/components/Problem";
import { SettingsRow, SettingsSection } from "@/components/SettingsRow";
import { Select, SelectItem, SelectTrigger, SelectValue } from "@avoid.quest/ui";
import { SelectList } from "@/components/SelectList";
import { errorText } from "@/error-text";
import { useUpdateCenter } from "@/session/update-center";
import { UpdateReview } from "@/sections/updates/UpdateReview";
import { updateBusy } from "@/sections/updates/update-presentation";
import { SettingsLayout } from "../SettingsLayout";
import { useSettingsScope } from "../settings-scope";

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
        <SettingsSection
          title={channels.length > 1 ? "Channels" : undefined}
          description={channels.length > 1 ? preview : undefined}
        >
          {channels.map(({ id, name, state }) => (
            <SettingsRow
              key={id}
              label={channels.length > 1 ? name : "Channel"}
              htmlFor={`update-channel-${id}`}
              description={channels.length > 1 ? undefined : preview}
            >
              <Select
                value={state!.channel}
                disabled={busy || checking || updateBusy(state)}
                onValueChange={(value) => value && run(() => setChannel(id, value))}
              >
                <SelectTrigger id={`update-channel-${id}`} className="w-40">
                  <SelectValue />
                </SelectTrigger>
                <SelectList>
                  <SelectItem value="latest">Stable</SelectItem>
                  <SelectItem value="preview">Preview</SelectItem>
                </SelectList>
              </Select>
            </SettingsRow>
          ))}
        </SettingsSection>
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
