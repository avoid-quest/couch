import { Button } from "@avoid.quest/ui";
import { useMutation } from "@tanstack/react-query";

import { Problem } from "@/components/Problem";
import {
  SettingsRow,
  SettingsSection,
  SwitchRow,
} from "@/components/SettingsRow";
import { canSetReporting } from "@/error-reporting";
import { ShareButton } from "@/sections/share/ShareControl";
import { useShowShare } from "@/sections/share/show-share";
import { useShell } from "@/sections/shell/AppShell";
import { couchApp } from "@/session/native-context";
import { useSessionGate } from "@/session/session-context";
import { useUpdateCenter } from "@/session/update-center";

import { version } from "../../../../package.json" with { type: "json" };
import { Advanced } from "./Advanced";
import { LiveCaptureRate } from "./AdvancedAudioSettings";
import { TvInterfaceSize } from "./couch/TvInterfaceSize";
import { useSettingsScope } from "./settings-scope";
import { SettingsLayout } from "./SettingsLayout";
import { CouchChoice } from "./this-device/CouchChoice";
import { DeviceNameSettings } from "./this-device/DeviceNameSettings";
import { DeviceSharingSettings } from "./this-device/DeviceSharingSettings";
import { DeviceTextSize } from "./this-device/DeviceTextSize";
import { ErrorReportingSetting } from "./this-device/ErrorReportingSetting";
import { QuitAppSettings } from "./this-device/QuitAppSettings";

function KeepAwake() {
  const { screenWakeLock } = useSessionGate();
  return (
    <SwitchRow
      label="Keep the screen awake while playing"
      description={screenWakeLock.reason || undefined}
      problem={
        <Problem
          error={screenWakeLock.error}
          onRetry={screenWakeLock.retryable ? screenWakeLock.retry : undefined}
        />
      }
      checked={screenWakeLock.enabled}
      disabled={!screenWakeLock.supported}
      onCheckedChange={screenWakeLock.save}
    />
  );
}

function Version() {
  const { targets } = useUpdateCenter();
  const app = targets.find((target) => target.local)?.state?.version;
  return (
    <SettingsRow label="Version">
      <span className="text-body text-muted-foreground tabular-nums">
        {app ?? version}
      </span>
    </SettingsRow>
  );
}

function Logs() {
  const showing = useMutation({ mutationFn: async () => couchApp?.showLogs() });
  return (
    <SettingsRow
      label="Logs"
      description="What Couch did in this run and the one before."
      problem={<Problem what="Couldn't open the logs." error={showing.error} />}
    >
      <Button variant="secondary" onClick={() => showing.mutate()}>
        Show logs
      </Button>
    </SettingsRow>
  );
}

export function ThisDevicePage() {
  const { credentials } = useShell();
  const { nativeHost, localHost, tvPresentation, connected, details, state } =
    useSessionGate();
  const { host, couch, administrator } = useSettingsScope();
  const share = useShowShare();
  const canCapture = !!navigator.mediaDevices?.getUserMedia;
  const hasLogs = !!couchApp && !tvPresentation;
  return (
    <SettingsLayout section="device">
      <SettingsSection>
        <DeviceNameSettings />
        {!host && <DeviceSharingSettings />}
        {!tvPresentation ? (
          <DeviceTextSize />
        ) : (
          administrator &&
          state?.appearance && (
            <TvInterfaceSize
              appearance={state.appearance}
              credentials={credentials}
              connected={connected}
              native
            />
          )
        )}
        {!nativeHost && <KeepAwake />}
        {canCapture && !share.shown && (
          <SettingsRow label="Share screen or sound">
            <ShareButton variant="secondary">Share</ShareButton>
          </SettingsRow>
        )}
      </SettingsSection>
      <CouchChoice
        credentials={credentials}
        installationName={state?.installationName ?? details?.name}
      />
      <SettingsSection>
        <Version />
        <QuitAppSettings host={host} couch={couch} />
      </SettingsSection>
      {(canCapture || canSetReporting || hasLogs) && (
        <Advanced>
          <SettingsSection>
            {canCapture && (
              <SwitchRow
                label="Show Share in the header"
                checked={share.shown}
                onCheckedChange={share.save}
              />
            )}
            {localHost && <LiveCaptureRate />}
            <ErrorReportingSetting />
            {hasLogs && <Logs />}
          </SettingsSection>
        </Advanced>
      )}
    </SettingsLayout>
  );
}
