import type { ReactNode } from "react";
import { Check } from "lucide-react";
import { ToggleGroup, ToggleGroupItem } from "@avoid.quest/ui";
import { cn } from "@/lib/utils";

export type Choice<T extends string> = {
  value: T;
  label: ReactNode;
  count?: ReactNode;
  disabled?: boolean;
};

/** The `tabIndex` of a group's option: Tab and a remote's arrows enter at the chosen one, not at the first. */
export function choiceTabIndex(
  options: { value: string; disabled?: boolean }[],
  chosen: string,
  own: string,
) {
  if (!options.some((option) => option.value === chosen && !option.disabled)) return undefined;
  return own === chosen ? 0 : -1;
}

/**
 * Inline choices where the selected option carries a check (Clock). Focus
 * inversion stays unambiguous because selection never fills the background.
 */
export function ChoiceGroup<T extends string>({
  label,
  value,
  onValueChange,
  options,
  orientation = "horizontal",
  disabled,
  className,
}: {
  label: string;
  value: T;
  onValueChange: (value: T) => void;
  options: Choice<T>[];
  orientation?: "horizontal" | "vertical";
  disabled?: boolean;
  className?: string;
}) {
  return (
    <ToggleGroup
      aria-label={label}
      orientation={orientation}
      loopFocus={false}
      value={[value]}
      disabled={disabled}
      onValueChange={([next]) => next && onValueChange(next)}
      className={cn(
        "flex-wrap gap-0",
        orientation === "vertical" && "w-full flex-col items-stretch",
        className,
      )}
    >
      {options.map((option) => (
        <ToggleGroupItem
          key={option.value}
          value={option.value}
          disabled={option.disabled}
          tabIndex={choiceTabIndex(options, value, option.value)}
          className="justify-start gap-2 px-2 font-normal aria-pressed:bg-transparent data-pressed:bg-transparent"
        >
          <Check aria-hidden="true" className={option.value === value ? "" : "invisible"} />
          {option.label}
          {option.count != null && (
            <span className="ml-auto pl-3 text-muted-foreground">{option.count}</span>
          )}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}
