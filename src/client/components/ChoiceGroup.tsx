import type { ReactNode } from "react";
import { Check } from "lucide-react";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { cn } from "@/lib/utils";

export type Choice<T extends string> = {
  value: T;
  label: ReactNode;
  count?: ReactNode;
  disabled?: boolean;
};

/**
 * Inline choices where the selected option carries a check (Clock). Focus
 * inversion stays unambiguous because selection never fills the background.
 * `segmented` (a setting's row) sets the choices on one quiet track and raises
 * the selected one a step, so it weighs no more than a switch; focus still
 * inverts, and a focused selected choice shows its check so it reads as chosen.
 */
export function ChoiceGroup<T extends string>({
  label,
  value,
  onValueChange,
  options,
  orientation = "horizontal",
  variant = "checks",
  disabled,
  className,
}: {
  label: string;
  value: T;
  onValueChange: (value: T) => void;
  options: Choice<T>[];
  orientation?: "horizontal" | "vertical";
  variant?: "checks" | "segmented";
  disabled?: boolean;
  className?: string;
}) {
  return (
    <ToggleGroup
      type="single"
      aria-label={label}
      orientation={orientation}
      spacing={0}
      value={value}
      disabled={disabled}
      onValueChange={(next) => {
        if (next) onValueChange(next as T);
      }}
      className={cn(
        "flex-wrap",
        orientation === "vertical" && "w-full flex-col items-stretch",
        variant === "segmented" && "gap-0 rounded-lg bg-secondary p-0.5",
        className,
      )}
    >
      {options.map((option) => (
        <ToggleGroupItem
          key={option.value}
          value={option.value}
          disabled={option.disabled}
          className={
            variant === "segmented"
              ? "h-7 gap-1 rounded-md font-medium group-data-[spacing=0]/toggle-group:px-3 text-muted-foreground touch:h-10 data-[state=on]:bg-fill-hover data-[state=on]:text-foreground"
              : "justify-start gap-2 font-normal data-[state=on]:bg-transparent"
          }
        >
          {variant === "checks" && (
            <Check aria-hidden="true" className={option.value === value ? "" : "invisible"} />
          )}
          {variant === "segmented" && option.value === value && (
            <Check aria-hidden="true" className="hidden group-focus-visible/toggle:block" />
          )}
          {option.label}
          {option.count != null && (
            <span className="ml-auto pl-3 text-muted-foreground">{option.count}</span>
          )}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}
