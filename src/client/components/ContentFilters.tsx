import { useLayoutEffect, useRef, type ReactNode } from "react";
import { ToggleGroup, ToggleGroupItem } from "@avoid.quest/ui";
import { choiceTabIndex } from "@/components/ChoiceGroup";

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
  // What is chosen is in sight, however far along the line it stands.
  const line = useRef<HTMLDivElement>(null);
  const shown = useRef<string>(undefined);
  useLayoutEffect(() => {
    const row = line.current;
    const on = row?.querySelector<HTMLElement>("[aria-pressed=true]");
    if (!row || !on || shown.current === on.textContent) return;
    shown.current = on.textContent;
    row.scrollLeft = on.offsetLeft - (row.clientWidth - on.offsetWidth) / 2;
  });
  return (
    <div role="group" aria-label={label} data-nav-row className="strip tabs">
      <div ref={line} className="strip-line tabs">
        {children}
      </div>
      {actions && <div className="strip-actions">{actions}</div>}
    </div>
  );
}

/** One of a few words, in a Strip or in a glass of its own (`tabs`). With `onClear` a press on the chosen one takes it back. */
export function FilterChoice<T extends string>({
  label,
  value,
  onChange,
  onClear,
  options,
}: {
  label: string;
  value: T | undefined;
  onChange: (value: T) => void;
  onClear?: () => void;
  options: Option<T>[];
}) {
  return (
    <ToggleGroup<T>
      aria-label={label}
      spacing={0}
      loopFocus={false}
      {...(onClear
        ? {
            value: value ? [value] : [],
            onValueChange: ([next]: T[]) => (next ? onChange(next) : onClear()),
          }
        : { required: true, value: value ?? null, onValueChange: onChange })}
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
