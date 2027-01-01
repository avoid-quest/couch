import { Button } from "@avoid.quest/ui";
import { useMutation } from "@tanstack/react-query";

import { Problem } from "@/components/Problem";
import { SettingsRow } from "@/components/SettingsRow";
import { couchApp } from "@/session/native-context";

export function QuitAppSettings({
  host,
  couch,
}: {
  host: boolean;
  couch: string;
}) {
  const quitting = useMutation({ mutationFn: async () => couchApp?.quit?.() });
  if (!couchApp?.quit) return null;
  return (
    <SettingsRow
      data-tv-local-only
      label="Quit Couch"
      description={
        host
          ? `Stops this app and ${couch}, the Couch it runs. Devices using it will disconnect.`
          : `Stops this app. ${couch} keeps playing.`
      }
      problem={<Problem what="Couldn't quit." error={quitting.error} />}
    >
      <Button
        variant="secondary"
        disabled={quitting.isPending}
        onClick={() => quitting.mutate()}
      >
        {quitting.isPending ? "Quitting…" : "Quit Couch"}
      </Button>
    </SettingsRow>
  );
}
