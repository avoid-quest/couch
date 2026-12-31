import { useId, type ReactNode } from "react";
import { Select, SelectItem, SelectTrigger, SelectValue } from "@avoid.quest/ui";
import { SelectList } from "./SelectList";
import { SettingsRow, type SettingsRowProps } from "./SettingsRow";

/** A setting with one answer of several: it shows the one that is chosen, and a press lists them. */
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
  /** Where none of them is chosen. */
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
        <SelectTrigger
          id={id}
          className="-mr-3 border-transparent bg-transparent text-(length:--text-body) text-muted-foreground hover:text-foreground dark:bg-transparent dark:hover:bg-transparent"
        >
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
