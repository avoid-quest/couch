import { useRef, type ReactNode } from "react";
import { Search, X } from "lucide-react";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
  ToggleGroup,
  ToggleGroupItem,
} from "@avoid.quest/ui";
import { choiceTabIndex } from "@/components/ChoiceGroup";
import { cn } from "@/lib/utils";

export type Option<T extends string> = { value: T; label: string; detail?: ReactNode };

/** Strip: a page's filters, then at most two things to do after a line (`actions`). One line, under the header. */
export function Strip({
  label,
  actions,
  children,
}: {
  label: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div role="group" aria-label={label} data-nav-row className="strip tabs glass">
      {children}
      {actions && (
        <>
          <span aria-hidden="true" className="mx-2 my-2 w-px shrink-0 bg-border" />
          {actions}
        </>
      )}
    </div>
  );
}

/** One of a few words, in a Strip or in a glass of its own (`tabs`). `value` may be none of them. */
export function FilterChoice<T extends string>({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: T | undefined;
  /** It says the chosen one too, when that is pressed again. */
  onChange: (value: T) => void;
  options: Option<T>[];
}) {
  return (
    <ToggleGroup
      aria-label={label}
      spacing={0}
      loopFocus={false}
      value={value ? [value] : []}
      onValueChange={([next]) => {
        const said = next ?? value;
        if (said) onChange(said);
      }}
      className="h-full"
    >
      {options.map((option) => (
        <ToggleGroupItem
          key={option.value}
          value={option.value}
          tabIndex={choiceTabIndex(options, value ?? "", option.value)}
        >
          {option.label}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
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
    <InputGroup className={cn("w-auto min-w-48 flex-1 sm:max-w-72", className)}>
      <InputGroupAddon>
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
        className="[&::-webkit-search-cancel-button]:hidden"
      />
      {value && (
        <InputGroupAddon align="inline-end" className="p-0 text-current">
          <InputGroupButton
            size="icon-sm"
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
