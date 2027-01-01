import {
  Select,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@avoid.quest/ui";
import { useId, type ReactNode } from "react";

import { SelectList } from "./SelectList";
import { SettingsRow, type SettingsRowProps } from "./SettingsRow";

export function ChoiceRow<Value extends string>({
  value,
  options,
  disabled,
  onValueChange,
  placeholder,
  children,
  ...row
}: Omit<SettingsRowProps, "htmlFor" | "id"> & {
  value: Value | null;
  options: { value: Value; label: ReactNode }[];
  disabled?: boolean;
  onValueChange: (value: Value) => void;
  placeholder?: string;
}) {
  const id = useId();
  return (
    <SettingsRow htmlFor={id} {...row}>
      {children}
      <Select
        value={value}
        disabled={disabled}
        onValueChange={(next) => next !== null && onValueChange(next)}
      >
        <SelectTrigger id={id}>
          <SelectValue placeholder={placeholder}>
            {options.find((option) => option.value === value)?.label}
          </SelectValue>
        </SelectTrigger>
        <SelectList align="end">
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectList>
      </Select>
    </SettingsRow>
  );
}
