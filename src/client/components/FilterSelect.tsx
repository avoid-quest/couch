import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@avoid.quest/ui";
import { cn } from "@/lib/utils";
import type { Option } from "./ContentFilters";

/** Many choices: a Select whose value names itself, so it needs no label above it. */
export function FilterSelect<T extends string>({
  label,
  value,
  onChange,
  options,
  className,
}: {
  label: string;
  value: T;
  onChange: (value: T) => void;
  options: Option<T>[];
  className?: string;
}) {
  return (
    <Select<T> value={value} onValueChange={(next) => next != null && onChange(next)}>
      <SelectTrigger
        aria-label={label}
        className={cn(
          "max-w-full min-w-0 sm:max-w-64 [&_[data-slot=select-value]]:min-w-0",
          className,
        )}
      >
        <SelectValue>
          <span className="truncate">
            {options.find((option) => option.value === value)?.label ?? value}
          </span>
        </SelectValue>
      </SelectTrigger>
      <SelectContent alignItemWithTrigger={false} className="max-w-[calc(100vw-2rem)]">
        {options.map((option) => (
          <SelectItem
            key={option.value}
            value={option.value}
            className="break-words [&>span:last-child]:min-w-0"
          >
            {option.label}
            {option.detail != null && (
              <span className="ml-2 tabular-nums opacity-65">
                {" "}
                {typeof option.detail === "number" ? `(${option.detail})` : option.detail}
              </span>
            )}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
