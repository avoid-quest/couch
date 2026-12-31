import { Problem } from "@/components/Problem";
import { useCaptureRatePreference } from "@/audio-settings";
import { SettingsRow, SettingsSection } from "@/components/SettingsRow";
import { Select, SelectItem, SelectTrigger, SelectValue } from "@avoid.quest/ui";
import { SelectList } from "@/components/SelectList";
import { captureRateOptions } from "../../../shared/audio-settings";

export function ClientAudioSettings({ capture = false }: { capture?: boolean }) {
  const rate = useCaptureRatePreference();
  if (!capture) return null;
  return (
    <SettingsSection title="Advanced audio">
      <SettingsRow
        label="Live audio capture sample rate"
        htmlFor="live-capture-rate"
        description="For the next Live share. An explicit rate also changes a native input's device rate, which other apps share."
        problem={<Problem error={rate.error} />}
      >
        <Select value={rate.value} onValueChange={(value) => value && rate.save(value)}>
          <SelectTrigger id="live-capture-rate">
            <SelectValue />
          </SelectTrigger>
          <SelectList>
            {captureRateOptions.map((value) => (
              <SelectItem key={value} value={value}>
                {value === "auto" ? "Automatic" : `${Number(value) / 1000} kHz`}
              </SelectItem>
            ))}
          </SelectList>
        </Select>
      </SettingsRow>
    </SettingsSection>
  );
}
