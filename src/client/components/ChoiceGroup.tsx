import { ToggleGroup, ToggleGroupItem } from "@avoid.quest/ui";
import { Predicate } from "effect";
import { Check } from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

export type Choice<T extends string> = {
  value: T;
  label: ReactNode;
  count?: ReactNode;
  disabled?: boolean;
};

export function choiceTabIndex(
  options: { value: string; disabled?: boolean }[],
  chosen: string,
  own: string
) {
  if (!options.some((option) => option.value === chosen && !option.disabled))
    return undefined;
  return own === chosen ? 0 : -1;
}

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
    <ToggleGroup<T>
      required
      ends="tight"
      aria-label={label}
      orientation={orientation}
      loopFocus={false}
      value={value}
      disabled={disabled}
      onValueChange={onValueChange}
      className={cn(
        // oxlint-disable-next-line shadcn/no-restyle -- The choices touch, so nothing between two of them misses a press.
        "flex-wrap gap-0",
        orientation === "vertical" && "w-full flex-col items-stretch",
        className
      )}
    >
      {options.map((option) => (
        <ToggleGroupItem
          key={option.value}
          value={option.value}
          disabled={option.disabled}
          tabIndex={choiceTabIndex(options, value, option.value)}
          className="justify-start"
        >
          <Check
            aria-hidden="true"
            className={cn("mr-1", option.value !== value && "invisible")}
          />
          {option.label}
          {Predicate.isNotNullish(option.count) && (
            <span className="text-muted-foreground ml-auto pl-4">
              {option.count}
            </span>
          )}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}
