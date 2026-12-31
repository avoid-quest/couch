import { useState } from "react";
import { Problem } from "@/components/Problem";
import { ChoiceRow } from "@/components/SettingsRow";
import { interfaceSizes } from "../../../../shared/appearance";
import { saveRemoteInterfaceSize, useRemoteInterfaceSize } from "../../../interface-size";

const sizeChoices = interfaceSizes.map((size) => ({
  value: String(size.value),
  label: size.label,
}));

/** Text size on this device only. A TV's is the Couch's (TvInterfaceSize). */
export function DeviceTextSize() {
  const size = useRemoteInterfaceSize();
  const [unsaved, setUnsaved] = useState(false);
  const change = async (value: string) => {
    const next = interfaceSizes.find((size) => String(size.value) === value);
    if (next) setUnsaved(!(await saveRemoteInterfaceSize(next.value)));
  };
  return (
    <ChoiceRow
      label="Text size"
      value={String(size)}
      options={sizeChoices}
      onValueChange={(value) => void change(value)}
      problem={<Problem error={unsaved && "It works for now, but this browser didn't keep it."} />}
    />
  );
}
