import { ToggleGroup, ToggleGroupItem } from "@avoid.quest/ui";
import { useLayoutEffect, useRef, type ReactNode } from "react";

import { choiceTabIndex } from "@/components/ChoiceGroup";

export type Option<T extends string> = {
  value: T;
  label: string;
  detail?: ReactNode;
};

export function Strip({
  label,
  actions,
  children,
}: {
  label: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  const line = useRef<HTMLDivElement>(null);
  const shown = useRef<string>(undefined);
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- The line slides to the filter that was chosen.
  useLayoutEffect(() => {
    const row = line.current;
    const on = row?.querySelector<HTMLElement>("[aria-pressed=true]");
    if (!row || !on || shown.current === on.textContent) return;
    shown.current = on.textContent;
    row.scrollLeft = on.offsetLeft - (row.clientWidth - on.offsetWidth) / 2;
  });
  return (
    <fieldset aria-label={label} data-nav-row className="strip tabs min-w-auto">
      <div ref={line} className="strip-line tabs">
        {children}
      </div>
      {actions && <div className="strip-actions">{actions}</div>}
    </fieldset>
  );
}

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
