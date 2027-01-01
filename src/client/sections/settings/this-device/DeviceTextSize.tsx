import { useState } from "react";

import { ChoiceRow } from "@/components/ChoiceRow";
import { Problem } from "@/components/Problem";

import { interfaceSizes } from "../../../../shared/appearance";
import {
  saveRemoteInterfaceSize,
  useRemoteInterfaceSize,
} from "../../../interface-size";

const sizeChoices = interfaceSizes.map((size) => ({
  value: String(size.value),
  label: size.label,
}));

export function DeviceTextSize() {
  const size = useRemoteInterfaceSize();
  const [unsaved, setUnsaved] = useState(false);
  const change = async (value: string) => {
    const next = interfaceSizes.find((other) => String(other.value) === value);
    if (next) setUnsaved(!(await saveRemoteInterfaceSize(next.value)));
  };
  return (
    <ChoiceRow
      label="Text size"
      value={String(size)}
      options={sizeChoices}
      onValueChange={(value) => void change(value)}
      problem={
        <Problem
          error={
            unsaved && "It works for now, but this browser didn't keep it."
          }
        />
      }
    />
  );
}
