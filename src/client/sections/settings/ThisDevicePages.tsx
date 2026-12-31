import { useMutation } from "@tanstack/react-query";
import { ChoiceGroup } from "@/components/ChoiceGroup";
import { Problem } from "@/components/Problem";
import { SettingsRow, SettingsSection, SwitchRow } from "@/components/SettingsRow";
import { Button } from "@avoid.quest/ui";
import { canSetReporting } from "@/error-reporting";
import { homeRowLabels, removeFromHome, useHomeRows } from "@/sections/home/home-rows";
import { ShareButton } from "@/sections/share/ShareControl";
import { useShowShare } from "@/sections/share/show-share";
import { useShell } from "@/sections/shell/AppShell";
import { couchApp } from "@/session/native-context";
import { useSessionGate } from "@/session/session-context";
import { useUpdateCenter } from "@/session/update-center";
import { videoQualityOptions } from "@/video-quality";
import { version } from "../../../../package.json" with { type: "json" };
import { Advanced } from "./Advanced";
import { LiveCaptureRate } from "./AdvancedAudioSettings";
import { SectionRowsSettings } from "./SectionRowsSettings";
import { SettingsLayout } from "./SettingsLayout";
import { useSettingsScope } from "./settings-scope";
import { TvInterfaceSize } from "./couch/TvInterfaceSize";
import { CouchChoice } from "./this-device/CouchChoice";
import { ErrorReportingSetting } from "./this-device/ErrorReportingSetting";
import { DeviceNameSettings } from "./this-device/DeviceNameSettings";
import { DeviceSharingSettings } from "./this-device/DeviceSharingSettings";
import { DeviceTextSize } from "./this-device/DeviceTextSize";
import { QuitAppSettings } from "./this-device/QuitAppSettings";

// What changes only on the device in hand, and what it lets others do.

export function ThisDevicePage() {
  const { credentials } = useShell();
  const {
    nativeHost,
    localHost,
    tvPresentation,
    connected,
    details,
    state,
    videoQualityPreference,
  } = useSessionGate();
  const { host, couch, administrator } = useSettingsScope();
  const share = useShowShare();
  const canCapture = !!navigator.mediaDevices?.getUserMedia;
  const hasLogs = !!couchApp && !tvPresentation;
  return (
    <SettingsLayout section="device">
      <SettingsSection>
        <DeviceNameSettings />
        {/* The computer that runs the Couch lets others play while Share on network is on. */}
        {!host && <DeviceSharingSettings />}
        {/* A TV's text size is the Couch's: one for every TV, and an admin's to change. */}
        {!tvPresentation ? (
          <DeviceTextSize />
        ) : (
          administrator &&
          state?.appearance && (
            <TvInterfaceSize
              appearance={state.appearance}
              credentials={credentials}
              connected={connected}
              administrator
              native
            />
          )
        )}
        {!nativeHost && <KeepAwake />}
        <SettingsRow
          label="Online video quality"
          description="For video you start here, wherever it plays."
          problem={<Problem error={videoQualityPreference.error} />}
        >
          <ChoiceGroup
            label="Online video quality"
            value={videoQualityPreference.quality}
            options={videoQualityOptions}
            onValueChange={videoQualityPreference.save}
          />
        </SettingsRow>
        {/* Hidden from the header (a TV's default), Share starts here. */}
        {canCapture && !share.shown && (
          <SettingsRow label="Share screen or sound">
            <ShareButton tv={tvPresentation}>Share</ShareButton>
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
            {/* The rate is a Live input's, which only the computer that runs the Couch can share. */}
            {localHost && <LiveCaptureRate />}
            <ErrorReportingSetting />
            {hasLogs && <Logs />}
          </SettingsSection>
        </Advanced>
      )}
    </SettingsLayout>
  );
}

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

/** This app's own version, or that of the Couch a browser opened its page from. */
function Version() {
  const { targets } = useUpdateCenter();
  const app = targets.find((target) => target.local)?.state?.version;
  return (
    <SettingsRow label="Version">
      <span className="text-body text-muted-foreground tabular-nums">{app ?? version}</span>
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

export function HomeSettingsPage() {
  const home = useHomeRows();
  return (
    <SettingsLayout section="home">
      <SectionRowsSettings
        page="Home"
        labels={homeRowLabels}
        layout={home}
        onRemove={removeFromHome}
      />
    </SettingsLayout>
  );
}
