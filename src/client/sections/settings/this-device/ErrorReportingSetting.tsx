import { useMutation } from "@tanstack/react-query";
import { NotSaved } from "@/components/Problem";
import { SettingsRow } from "@/components/SettingsRow";
import { Switch } from "@avoid.quest/ui";
import { useSessionGate } from "@/session/session-context";
import { canSetReporting, saveReporting, useErrorReporting } from "@/error-reporting";

export function ErrorReportingSetting() {
  const enabled = useErrorReporting();
  const { nativeHost, localHost } = useSessionGate();
  const saving = useMutation({ mutationFn: saveReporting });
  if (!canSetReporting) return null;
  // The app lets another Couch's page turn reports off, never on.
  const locked = nativeHost && !localHost && !enabled;
  return (
    <SettingsRow
      label="Send error reports"
      htmlFor="error-reporting"
      description={
        locked
          ? "To turn on error reports, choose This computer under Connection first."
          : "Share error messages, stack traces, Couch version, system details, performance timings and startup logs with Sentry in Germany. Error text can contain private details. Sentry sees the sending IP address."
      }
      problem={<NotSaved save={saving} />}
    >
      <Switch
        size="sm"
        id="error-reporting"
        checked={enabled}
        onCheckedChange={(value) => saving.mutate(value)}
        disabled={saving.isPending || locked}
      />
    </SettingsRow>
  );
}
