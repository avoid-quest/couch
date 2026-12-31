import { useState } from "react";
import { Problem } from "@/components/Problem";
import { ChoiceGroup } from "@/components/ChoiceGroup";
import { SettingsRow } from "@/components/SettingsRow";
import { interfaceSizes, type InterfaceSize } from "../../../../shared/appearance";
import { saveRemoteInterfaceSize, useRemoteInterfaceSize } from "../../../interface-size";

const sizeChoices = interfaceSizes.map((size) => ({
  value: String(size.value),
  label: size.label,
}));

/** Text size on this device only. A TV's text size is the Couch's, in Settings → TV. */
export function DeviceTextSize() {
  const size = useRemoteInterfaceSize();
  const [unsaved, setUnsaved] = useState(false);
  const change = async (value: InterfaceSize) =>
    setUnsaved(!(await saveRemoteInterfaceSize(value)));
  return (
    <>
      <SettingsRow
        label="Text size"
        description="Not video or subtitles."
        problem={
          <Problem error={unsaved && "It works for now, but this browser didn't keep it."} />
        }
      >
        <ChoiceGroup
          label="Text size on this device"
          value={String(size)}
          options={sizeChoices}
          onValueChange={(value) => void change(Number(value) as InterfaceSize)}
        />
      </SettingsRow>
    </>
  );
}
