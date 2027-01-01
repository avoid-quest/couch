import type { LucideIcon } from "lucide-react";
import { Select, SelectItem, SelectTrigger, SelectValue } from "@avoid.quest/ui";
import { SelectList } from "@/components/SelectList";
import { cn } from "@/lib/utils";
import type { Option } from "./ContentFilters";

/** Many choices: a Select whose value names itself, so it needs no label above it. */
export function FilterSelect<T extends string>({
  label,
  value,
  onChange,
  options,
  sign: Sign,
  className,
}: {
  label: string;
  value: T;
  onChange: (value: T) => void;
  options: Option<T>[];
  sign?: LucideIcon;
  className?: string;
}) {
  return (
    <Select<T> value={value} onValueChange={(next) => next != null && onChange(next)}>
      <SelectTrigger
        aria-label={label}
        className={cn(
          "max-w-full min-w-0 sm:max-w-64 [&_[data-slot=select-value]]:min-w-0",
          Sign && "max-md:[&>svg]:hidden",
          className,
        )}
      >
        <SelectValue>
          {Sign && <Sign aria-hidden="true" className="size-5 md:hidden" />}
          <span className={cn("truncate", Sign && "max-md:hidden")}>
            {options.find((option) => option.value === value)?.label ?? value}
          </span>
        </SelectValue>
      </SelectTrigger>
      <SelectList>
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
            {option.detail != null && (
              <span className="ml-2 tabular-nums opacity-65">
                {" "}
                {typeof option.detail === "number" ? `(${option.detail})` : option.detail}
              </span>
            )}
          </SelectItem>
        ))}
      </SelectList>
    </Select>
  );
}
