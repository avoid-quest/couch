import { NotSaved } from "@/components/Problem";
import { playbackControls } from "@/session/playback-controls";
import type { PlaybackControls } from "../../../../shared/protocol";
import { useMutation } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { ChoiceRow } from "@/components/ChoiceRow";
import { SettingsSection, SwitchRow } from "@/components/SettingsRow";
import { Advanced } from "../Advanced";
import type { WatchingProfile } from "../../../../shared/viewing";
import type {
  Action,
  PlaybackPreferences as Preferences,
  ProfilePlaybackPreferences,
} from "../../../../shared/protocol";
import { playbackLanguages } from "../../../playback-languages";
import { playbackSpeeds } from "../../../../shared/playback-default";

// Original is the empty language code, which a choice can't carry as its value.
const original = "original";

const first = ["it", "en"];
/** Every language, Italian and English first. */
const languages = (chosen: string) =>
  playbackLanguages(chosen)
    .map(({ code, name }) => ({ value: code, label: name }))
    .toSorted((a, b) => Number(first.includes(b.value)) - Number(first.includes(a.value)));

export function PlaybackPreferences({
  profile,
  preferences,
  connected,
  onCommand,
  controls: rights,
  children,
  advanced,
}: {
  controls?: PlaybackControls;
  profile: WatchingProfile;
  preferences: Preferences;
  connected: boolean;
  /** Fails with why, which the row says. */
  onCommand: (action: Action) => Promise<unknown>;
  /** What else belongs among the rows, and under Advanced. */
  children?: ReactNode;
  advanced?: ReactNode;
}) {
  const controls = playbackControls({ controls: rights });
  const save = useMutation({
    mutationFn: (patch: Partial<ProfilePlaybackPreferences>) =>
      onCommand({ type: "preferences", profileId: profile.id, preferences: patch }),
  });
  // Show the pending choice until the session snapshot carries it.
  const values = { ...preferences.profile, ...(save.isPending ? save.variables : {}) };
  const disabled = !connected || save.isPending;
  const apply = (patch: Partial<ProfilePlaybackPreferences>) => {
    if (!disabled) save.mutate(patch);
  };
  // One choice is saved at a time, so what failed belongs to the row that sent it.
  const problem = (key: keyof ProfilePlaybackPreferences) =>
    save.variables && key in save.variables && <NotSaved save={save} />;

  // Without a language of their own no subtitles show, as when they are off.
  const subtitles = values.subtitles === "off" ? "off" : values.subtitleLanguage || "off";
  const speeds = [...new Set([...playbackSpeeds, values.speed])]
    .sort((a, b) => a - b)
    .map((value) => ({ value: String(value), label: `${value}×` }));
  return (
    <>
      <SettingsSection>
        {controls.programme && (
          <>
            <ChoiceRow
              label="Subtitles"
              description="For everyone"
              value={subtitles}
              options={[{ value: "off", label: "Off" }, ...languages(subtitles)]}
              disabled={disabled}
              onValueChange={(choice) =>
                apply(
                  choice === "off"
                    ? { subtitles: "off" }
                    : { subtitles: "auto", subtitleLanguage: choice },
                )
              }
              problem={problem("subtitles")}
            />
            <ChoiceRow
              label="Audio language"
              description="For everyone"
              value={values.audioLanguage || original}
              options={[{ value: original, label: "Original" }, ...languages(values.audioLanguage)]}
              disabled={disabled}
              onValueChange={(choice) =>
                apply({ audioLanguage: choice === original ? "" : choice })
              }
              problem={problem("audioLanguage")}
            />
          </>
        )}
        {children}
        {controls.queue && (
          <SwitchRow
            label="Autoplay"
            description="After Up next, the series, album or list goes on."
            problem={problem("autoplay")}
            checked={values.autoplay !== false}
            disabled={disabled}
            onCheckedChange={(autoplay) => apply({ autoplay })}
          />
        )}
      </SettingsSection>
      {(controls.speed || advanced) && (
        <Advanced>
          <SettingsSection>
            {controls.speed && (
              <ChoiceRow
                label="Speed"
                description="What everything starts at, for everyone."
                value={String(values.speed)}
                options={speeds}
                disabled={disabled}
                onValueChange={(value) => apply({ speed: Number(value) })}
                problem={problem("speed")}
              />
            )}
            {advanced}
          </SettingsSection>
        </Advanced>
      )}
    </>
  );
}
