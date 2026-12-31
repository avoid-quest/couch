import { Children, useId, type ComponentProps, type ReactNode } from "react";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldLabel,
  FieldLegend,
  FieldSet,
  FieldTitle,
  Select,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
} from "@avoid.quest/ui";
import { cn } from "@/lib/utils";
import { SelectList } from "./SelectList";

type RowProps = Omit<ComponentProps<"div">, "children"> & {
  label: ReactNode;
  htmlFor?: string;
  description?: ReactNode;
  /** What didn't work here (`Problem`): under the row. */
  problem?: ReactNode;
  children?: ReactNode;
};

/** By its name a search finds a setting on its page (settings-list.ts). */
const settingName = (label: ReactNode) => (typeof label === "string" ? label : undefined);

/**
 * One setting: its name on the left and its answer on the right, divided from the next. A field takes a line of its own
 * where the two don't fit beside each other.
 */
export function SettingsRow({
  label,
  htmlFor,
  description,
  problem,
  children,
  className,
  ...props
}: RowProps) {
  const name = "min-w-0 text-(length:--text-body)/(--text-body--line-height) font-medium";
  return (
    <Field
      data-setting={settingName(label)}
      className={cn(
        "relative min-h-16 flex-row flex-wrap items-center gap-x-6 gap-y-2 border-b border-border/60 py-3 *:w-auto",
        className,
      )}
      {...props}
    >
      <FieldContent
        className={cn(
          "min-w-0 gap-0.5 [overflow-wrap:anywhere]",
          description ? "basis-40" : "basis-24",
        )}
      >
        {htmlFor ? (
          <FieldLabel htmlFor={htmlFor} className={name}>
            {label}
          </FieldLabel>
        ) : (
          <FieldTitle className={name}>{label}</FieldTitle>
        )}
        {description && (
          <FieldDescription className="mt-0! max-w-[56ch] text-(length:--text-meta) text-pretty">
            {description}
          </FieldDescription>
        )}
      </FieldContent>
      {Children.toArray(children).length > 0 && (
        <div className="ml-auto flex max-w-full min-w-0 flex-wrap items-center justify-end gap-2 has-[form,[data-slot=input]]:grow has-[form,[data-slot=input]]:basis-56 @2xl:has-[form,[data-slot=input]]:max-w-88 [&>[data-variant=ghost]:last-child]:-mr-3">
          {children}
        </div>
      )}
      {problem && <div className="min-w-0 basis-full empty:hidden">{problem}</div>}
    </Field>
  );
}

// The whole row takes the press: the name lies over it, under what else can be pressed there.
const wholeRow =
  "[&_[data-slot=field-label]]:after:absolute [&_[data-slot=field-label]]:after:inset-0 [&_[data-slot=field-label]]:after:cursor-pointer [&_:is(button,a)]:relative [&_:is(button,a)]:z-1";

/** A setting that is on or off. */
export function SwitchRow({
  checked,
  disabled,
  onCheckedChange,
  children,
  className,
  ...row
}: Omit<RowProps, "htmlFor" | "id"> & {
  checked: boolean;
  disabled?: boolean;
  onCheckedChange: (checked: boolean) => void;
}) {
  const id = useId();
  return (
    <SettingsRow className={cn(!disabled && wholeRow, className)} htmlFor={id} {...row}>
      {children}
      <Switch id={id} checked={checked} disabled={disabled} onCheckedChange={onCheckedChange} />
    </SettingsRow>
  );
}

/** A setting with one answer of several: it shows the one that is chosen, and a press lists them. */
export function ChoiceRow<Value extends string>({
  value,
  options,
  disabled,
  onValueChange,
  placeholder,
  children,
  ...row
}: Omit<RowProps, "htmlFor" | "id"> & {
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

/** Settings that belong together inside a section: one name for all, and why. */
export function SettingsGroup({
  title,
  description,
  children,
  ...props
}: Omit<ComponentProps<"div">, "title"> & { title: ReactNode; description?: ReactNode }) {
  const id = useId();
  return (
    <div
      role="group"
      aria-labelledby={id}
      data-slot="settings-group"
      data-setting={settingName(title)}
      className="border-b border-border/60 pt-4 pb-1 [&_[data-slot=field]]:min-h-13 [&_[data-slot=field]]:border-0 [&_[data-slot=field]]:py-1.5 [&_[data-slot=field]]:pl-4"
      {...props}
    >
      <p id={id} className="text-body font-medium">
        {title}
      </p>
      {description && <p className="text-meta text-pretty text-muted-foreground">{description}</p>}
      {children}
    </div>
  );
}

/**
 * A titled group of settings. Rows sit flush and divided; anything else
 * (status lines, alerts, short text) gets breathing room above it.
 */
export function SettingsSection({
  title,
  description,
  children,
  className,
  ...props
}: Omit<ComponentProps<"fieldset">, "title" | "children"> & {
  title?: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <FieldSet
      data-setting={settingName(title)}
      className={cn("min-w-0 gap-2 [overflow-wrap:anywhere]", className)}
      {...props}
    >
      {title && (
        <FieldLegend className="mb-0 font-heading leading-7 font-semibold tracking-[-0.015em] data-[variant=legend]:text-(length:--text-heading)">
          {title}
        </FieldLegend>
      )}
      {description && (
        <FieldDescription className="nth-last-2:mt-0 [[data-variant=legend]+&]:mt-0">
          {description}
        </FieldDescription>
      )}
      {/* Space separates the heading; fine rules separate settings from each other. */}
      {Children.toArray(children).length > 0 && (
        <div className="@container flex min-w-0 flex-col [&>:not([data-slot=field],[data-slot=settings-group])]:mt-4 [&>:last-child]:border-b-0">
          {children}
        </div>
      )}
    </FieldSet>
  );
}
