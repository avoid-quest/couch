import { useMutation } from "@tanstack/react-query";
import { NotSaved } from "@/components/Problem";
import { SwitchRow } from "@/components/SettingsRow";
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
    <SwitchRow
      label="Send error reports"
      description={
        locked
          ? "To turn on error reports, choose This computer under Couch first."
          : "Share error messages, stack traces, Couch version, system details, performance timings and startup logs with Sentry in Germany. Error text can contain private details. Sentry sees the sending IP address."
      }
      problem={<NotSaved save={saving} />}
      checked={enabled}
      disabled={saving.isPending || locked}
      onCheckedChange={(value) => saving.mutate(value)}
    />
  );
}
