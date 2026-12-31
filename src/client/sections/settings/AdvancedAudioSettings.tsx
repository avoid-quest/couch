import { ChoiceRow } from "@/components/SettingsRow";
import { Problem } from "@/components/Problem";
import { useCaptureRatePreference } from "@/audio-settings";
import { captureRateOptions } from "../../../shared/audio-settings";

const rates = captureRateOptions.map((value) => ({
  value,
  label: value === "auto" ? "Automatic" : `${Number(value) / 1000} kHz`,
}));

export function LiveCaptureRate() {
  const rate = useCaptureRatePreference();
  return (
    <ChoiceRow
      label="Sample rate of a Live input"
      description="For the next Live share. Another rate than Automatic also changes the input's own, which other apps share."
      value={rate.value}
      options={rates}
      onValueChange={rate.save}
      problem={<Problem error={rate.error} />}
    />
  );
}
