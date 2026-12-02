import { useRef, type ComponentProps, type ReactNode } from "react";
import { Search, X } from "lucide-react";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "./ui/input-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/select";
import { ToggleGroup, ToggleGroupItem } from "./ui/toggle-group";
import { cn } from "@/lib/utils";

type Option<T extends string> = { value: T; label: string; detail?: ReactNode };

/**
 * A list's filters as one row above it, choices first and the text field last; it wraps on phones. Its first words
 * pull back by their padding, so they line up with the title above.
 */
export function FilterBar({ label, ...props }: { label: string } & ComponentProps<"div">) {
  return (
    <div
      role="group"
      aria-label={label}
      className="flex flex-wrap items-center gap-x-4 gap-y-2 [&>:first-child:not([data-slot=input-group])]:-ml-2"
      {...props}
    />
  );
}

/**
 * A few choices, words as the header's sections are: the chosen one ink, the rest quiet, so selection never fills
 * what focus inverts. On a phone
 * they stay one line that scrolls sideways.
 */
export function FilterChoice<T extends string>({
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
    <ToggleGroup
      type="single"
      aria-label={label}
      spacing={1}
      value={value}
      onValueChange={(next) => {
        if (next) onChange(next as T);
      }}
      className={cn(
        "max-w-full flex-wrap max-sm:flex-nowrap max-sm:overflow-x-auto max-sm:[scrollbar-width:none]",
        className,
      )}
    >
      {options.map((option) => (
        <ToggleGroupItem
          key={option.value}
          value={option.value}
          className="shrink-0 px-2 font-medium text-muted-foreground hover:bg-transparent hover:text-foreground data-[state=on]:bg-transparent data-[state=on]:text-foreground"
        >
          {option.label}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}

/** Many choices: a Select whose value names itself, so it needs no label above it; a text button, its value in ink. */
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
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger
        aria-label={label}
        className={cn(
          "max-w-full min-w-0 bg-transparent px-2 font-medium enabled:hover:border-transparent enabled:hover:bg-secondary sm:max-w-64 [&_[data-slot=select-value]]:min-w-0",
          className,
        )}
      >
        <SelectValue>
          <span className="truncate">
            {options.find((option) => option.value === value)?.label ?? value}
          </span>
        </SelectValue>
      </SelectTrigger>
      <SelectContent className="max-w-[calc(100vw-2rem)]">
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

/** The text filter: a search glyph, "Filter" (or its own placeholder), and a clear button only while there is text to clear. */
export function FilterInput({
  label,
  value,
  onChange,
  maxLength = 200,
  placeholder = "Filter",
  className,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  maxLength?: number;
  placeholder?: string;
  className?: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    // A dark fill with an Edge while typing, as every field; only the TV inverts it, where focus is the remote's one cue.
    <InputGroup
      className={cn(
        "w-auto min-w-48 flex-1 sm:max-w-72",
        className,
        "tv:has-[input:focus]:border-transparent tv:has-[input:focus]:bg-foreground tv:has-[input:focus]:text-background tv:has-[input:focus]:duration-0",
      )}
    >
      <InputGroupAddon className="tv:group-has-[input:focus]/input-group:text-background/65">
        <Search aria-hidden="true" />
      </InputGroupAddon>
      <InputGroupInput
        ref={input}
        type="search"
        aria-label={label}
        maxLength={maxLength}
        autoComplete="off"
        placeholder={placeholder}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="[&::-webkit-search-cancel-button]:hidden tv:focus:placeholder:text-background/65"
      />
      {value && (
        <InputGroupAddon align="inline-end" className="p-0 text-current">
          <InputGroupButton
            size="icon-sm"
            className="touch:size-11"
            aria-label="Clear filter"
            onClick={() => {
              onChange("");
              input.current?.focus();
            }}
          >
            <X aria-hidden="true" />
          </InputGroupButton>
        </InputGroupAddon>
      )}
    </InputGroup>
  );
}
