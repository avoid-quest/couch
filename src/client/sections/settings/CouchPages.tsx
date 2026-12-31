import { useMutation } from "@tanstack/react-query";
import { Problem } from "@/components/Problem";
import { ChoiceRow } from "@/components/ChoiceRow";
import { SettingsSection, SwitchRow } from "@/components/SettingsRow";
import type { SourceKind } from "@/components/sourceTypes";
import { useShell } from "@/sections/shell/AppShell";
import { thisDevice } from "@/session/presentation";
import { useSessionGate } from "@/session/session-context";
import { videoQualityOptions } from "@/video-quality";
import type { SettingsPage } from "../../../shared/settings-pages";
import { SettingsLayout } from "./SettingsLayout";
import { SettingsSources } from "./SettingsSources";
import { useHasTv, useSettingsScope } from "./settings-scope";
import { Advanced } from "./Advanced";
import { AirPlaySettings } from "./couch/AirPlaySettings";
import { BluetoothSettings } from "./couch/BluetoothSettings";
import { DevicesSettings } from "./couch/DevicesSettings";
import { DisplaySettings } from "./couch/DisplaySettings";
import { NetworkSettings } from "./couch/NetworkSettings";
import { PlaybackPreferences } from "./couch/PlaybackPreferences";
import { SoundDelay, SoundSettings } from "./couch/SoundSettings";
import { StartupSettings } from "./couch/StartupSettings";
import { TvInterfaceSize } from "./couch/TvInterfaceSize";
import { TvModeSettings } from "./couch/TvModeSettings";

// The Couch's own pages. SettingsLayout shows each only to a device that may change it, and the server enforces it. The
// Couch's name is its host's row in Devices (or This device's Name on the host itself).

export function DevicesPage({
  pairing,
  onPairingShown,
}: {
  pairing: boolean;
  onPairingShown: () => void;
}) {
  const { credentials } = useShell();
  const { connected, details, host, identity, remoteControlEnabled, state } = useSessionGate();
  const scope = useSettingsScope();
  const urls = host?.urls ?? details?.urls ?? (credentials ? [credentials.origin] : []);
  return (
    <SettingsLayout section="devices">
      {identity && credentials && (
        <DevicesSettings
          credentials={credentials}
          connected={connected}
          urls={urls}
          identity={identity}
          remoteControlEnabled={remoteControlEnabled}
          lanError={details?.lanError}
          administratorClaimed={state?.administratorClaimed !== false}
          hostName={scope.couch}
          online={
            new Set(state?.devices?.filter((device) => device.online).map((device) => device.id))
          }
          tvs={new Set(state?.devices?.filter((device) => device.tv).map((device) => device.id))}
          hostTv={!!(details?.tvAppliance ?? details?.tvPresentation)}
          pairing={pairing}
          onPairingShown={onPairingShown}
        />
      )}
    </SettingsLayout>
  );
}

/** How the Couch reaches the network. */
export function NetworkPage() {
  const { credentials } = useShell();
  const { connected, details, host, remoteControlEnabled } = useSessionGate();
  const scope = useSettingsScope();
  const urls = host?.urls ?? details?.urls ?? (credentials ? [credentials.origin] : []);
  return (
    <SettingsLayout section="network">
      {credentials && (
        <NetworkSettings
          credentials={credentials}
          connected={connected}
          urls={urls}
          remoteControlEnabled={remoteControlEnabled}
          managedLan={details?.lanError !== undefined}
          lanError={details?.lanError}
          device={scope.device}
          couch={scope.couch}
          host={scope.host}
        />
      )}
    </SettingsLayout>
  );
}

// Languages, Autoplay and Speed belong to the active watching profile, and any paired device changes them. The quality is
// this device's own, for what plays on its screen, whoever starts it.
export function PlaybackPage() {
  const { credentials } = useShell();
  const { connected, state, run, command, videoQualityPreference } = useSessionGate();
  const { administrator } = useSettingsScope();
  const profile = state?.activeProfile;
  const preferences = state?.preferences;
  const chooser = useMutation({
    mutationFn: (enabled: boolean) => run({ type: "askEveryDevice", enabled }),
  });
  return (
    <SettingsLayout section="playback">
      {profile && preferences && credentials && (
        <PlaybackPreferences
          controls={state?.controls}
          key={profile.id}
          profile={profile}
          preferences={preferences}
          connected={connected}
          onCommand={command}
          advanced={
            administrator && (
              <SwitchRow
                label="Ask every device where a shared source plays"
                description="Off: only the device that pressed Play asks."
                checked={chooser.isPending ? chooser.variables : (state?.askEveryDevice ?? false)}
                disabled={!connected || chooser.isPending}
                onCheckedChange={(enabled) => chooser.mutate(enabled)}
              />
            )
          }
        >
          <ChoiceRow
            label="Video quality"
            description={`For video that starts on ${thisDevice()}`}
            value={videoQualityPreference.own}
            options={videoQualityOptions}
            onValueChange={videoQualityPreference.save}
            problem={<Problem error={videoQualityPreference.error} />}
          />
        </PlaybackPreferences>
      )}
    </SettingsLayout>
  );
}

export function SourcesPage({ section }: { section: SettingsPage }) {
  const { credentials } = useShell();
  const { connected } = useSessionGate();
  const { administrator } = useSettingsScope();
  const source = section.startsWith("source-") ? (section.slice(7) as SourceKind) : undefined;
  return (
    <SettingsLayout section={section}>
      <SettingsSources
        canManage={administrator}
        connected={connected}
        credentials={credentials}
        source={source}
      />
    </SettingsLayout>
  );
}

/** The speakers and the TV of the computer that runs the Couch. */
export function TvAndSoundPage() {
  const { credentials } = useShell();
  const { connected, details, state, tvPresentation } = useSessionGate();
  const { couch } = useSettingsScope();
  const hasTv = useHasTv();
  if (!credentials || !details) return <SettingsLayout section="tv">{null}</SettingsLayout>;
  const isTv = !!details.tvPresentation;
  const isAppliance = details.tvAppliance ?? isTv;
  return (
    <SettingsLayout section="tv">
      {details.systemAudio && (
        <>
          <SoundSettings credentials={credentials} connected={connected} hostName={couch} />
          <BluetoothSettings credentials={credentials} connected={connected} />
        </>
      )}
      <AirPlaySettings
        availability={details.airplay}
        credentials={credentials}
        connected={connected}
        administrator
      />
      {(hasTv || details.tvModeChangeable) && (
        <SettingsSection title={details.systemAudio ? "TV" : undefined}>
          {hasTv && state?.appearance && (
            <TvInterfaceSize
              label="Text size on TVs"
              appearance={state.appearance}
              credentials={credentials}
              connected={connected}
              native={tvPresentation}
            />
          )}
          {details.tvModeChangeable && (
            <TvModeSettings
              key={String(isTv)}
              credentials={credentials}
              connected={connected}
              couch={couch}
              enabled={isTv}
            />
          )}
        </SettingsSection>
      )}
      {(details.systemAudio || isTv || isAppliance) && (
        <Advanced>
          {(details.systemAudio || isAppliance) && (
            <SettingsSection>
              {details.systemAudio && (
                <SoundDelay credentials={credentials} connected={connected} />
              )}
              {isAppliance && <StartupSettings credentials={credentials} connected={connected} />}
            </SettingsSection>
          )}
          {isTv && (
            <DisplaySettings title="Screen" credentials={credentials} connected={connected} />
          )}
        </Advanced>
      )}
    </SettingsLayout>
  );
}
