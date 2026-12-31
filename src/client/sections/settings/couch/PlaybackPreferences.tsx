import { NotSaved } from "@/components/Problem";
import { playbackControls } from "@/session/playback-controls";
import type { PlaybackControls } from "../../../../shared/protocol";
import { useMutation } from "@tanstack/react-query";
import { ChoiceGroup } from "@/components/ChoiceGroup";
import { SettingsRow } from "@/components/SettingsRow";
import { Select, SelectItem, SelectTrigger, SelectValue, Switch } from "@avoid.quest/ui";
import { SelectList } from "@/components/SelectList";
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

const languages = [
  { value: "it", label: "Italiano" },
  { value: "en", label: "English" },
];

export function PlaybackPreferences({
  profile,
  preferences,
  connected,
  onCommand,
  controls: rights,
}: {
  controls?: PlaybackControls;
  profile: WatchingProfile;
  preferences: Preferences;
  connected: boolean;
  /** Fails with why, which the row says. */
  onCommand: (action: Action) => Promise<void>;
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

  const language = (
    label: string,
    value: string,
    choices: { value: string; label: string }[],
    key: keyof ProfilePlaybackPreferences,
    pick: (choice: string) => Partial<ProfilePlaybackPreferences>,
  ) => (
    <SettingsRow label={label} problem={problem(key)}>
      <ChoiceGroup
        label={label}
        value={value}
        options={choices}
        disabled={disabled}
        onValueChange={(choice) => apply(pick(choice))}
      />
      <Select
        value={choices.some((choice) => choice.value === value) ? null : value}
        disabled={disabled}
        onValueChange={(code) => code && apply(pick(code))}
      >
        <SelectTrigger
          aria-label={`More ${label.toLowerCase()} options`}
          className="data-placeholder:text-foreground"
        >
          <SelectValue placeholder="More languages" />
        </SelectTrigger>
        <SelectList>
          {playbackLanguages(value)
            .filter((item) => !choices.some((choice) => choice.value === item.code))
            .map((item) => (
              <SelectItem key={item.code} value={item.code}>
                {item.name}
              </SelectItem>
            ))}
        </SelectList>
      </Select>
    </SettingsRow>
  );
  const speeds = [...new Set([...playbackSpeeds, values.speed])]
    .sort((a, b) => a - b)
    .map((value) => ({ value: String(value), label: `${value}×` }));
  return (
    <>
      {controls.queue && (
        <SettingsRow
          label="Autoplay"
          htmlFor="playback-autoplay"
          description="Continue the current series, album or playlist after your queued items."
          problem={problem("autoplay")}
        >
          <Switch
            size="sm"
            id="playback-autoplay"
            checked={values.autoplay !== false}
            disabled={disabled}
            onCheckedChange={(autoplay) => apply({ autoplay })}
          />
        </SettingsRow>
      )}
      {controls.programme &&
        language(
          "Audio language",
          values.audioLanguage || original,
          [{ value: original, label: "Original" }, ...languages],
          "audioLanguage",
          (choice) => ({ audioLanguage: choice === original ? "" : choice }),
        )}
      {/* Subtitles is one row: Off, or the language to show them in. Without a language none show. */}
      {controls.programme &&
        language(
          "Subtitles",
          values.subtitles === "off" ? "off" : values.subtitleLanguage || "off",
          [{ value: "off", label: "Off" }, ...languages],
          "subtitles",
          (choice) =>
            choice === "off"
              ? { subtitles: "off" }
              : { subtitles: "auto", subtitleLanguage: choice },
        )}
      {controls.speed && (
        <SettingsRow label="Speed" problem={problem("speed")}>
          <ChoiceGroup
            label="Speed"
            value={String(values.speed)}
            options={speeds}
            disabled={disabled}
            onValueChange={(value) => apply({ speed: Number(value) })}
          />
        </SettingsRow>
      )}
    </>
  );
}
