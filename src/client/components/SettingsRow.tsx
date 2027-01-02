import {
  Field,
  FieldContent,
  FieldDescription,
  FieldLabel,
  FieldLegend,
  FieldSet,
  FieldTitle,
  Switch,
} from "@avoid.quest/ui";
import { useId, type ComponentProps, type ReactNode } from "react";

import { cn } from "@/lib/utils";

export type SettingsRowProps = Omit<ComponentProps<"div">, "children"> & {
  label: ReactNode;
  htmlFor?: string;
  description?: ReactNode;
  problem?: ReactNode;
  children?: ReactNode;
};

const settingName = (label: ReactNode) =>
  typeof label === "string" ? label : undefined;

export function SettingsRow({
  label,
  htmlFor,
  description,
  problem,
  children,
  className,
  ...props
}: SettingsRowProps) {
  return (
    <div
      data-setting={settingName(label)}
      data-slot="field"
      className={cn(
        "border-border/60 relative flex min-h-16 border-b py-3",
        className
      )}
      {...props}
    >
      <Field data-slot="field-line" orientation="split">
        <FieldContent>
          {htmlFor ? (
            <FieldLabel htmlFor={htmlFor}>{label}</FieldLabel>
          ) : (
            <FieldTitle>{label}</FieldTitle>
          )}
          {description && (
            // oxlint-disable-next-line shadcn/no-restyle, shadcn/no-arbitrary-values -- A short line under the name; kit's small explanation stands 1.5 px higher.
            <FieldDescription className="mt-0! max-w-[56ch] text-xs text-pretty">
              {description}
            </FieldDescription>
          )}
        </FieldContent>
        {isShown(children) && (
          <div className="ms-auto flex max-w-full min-w-0 flex-wrap items-center justify-end gap-2 has-[form,[data-slot=input]]:grow has-[form,[data-slot=input]]:basis-56 @2xl:has-[form,[data-slot=input]]:max-w-88 [&>[data-variant=ghost]:last-child]:-mr-3">
            {children}
          </div>
        )}
        {problem && (
          <div className="min-w-0 basis-full empty:hidden">{problem}</div>
        )}
      </Field>
    </div>
  );
}

const wholeRow =
  "[&_[data-slot=field-label]]:after:absolute [&_[data-slot=field-label]]:after:inset-0 [&_[data-slot=field-label]]:after:cursor-pointer [&_:is(button,a)]:relative [&_:is(button,a)]:z-1";

export function SwitchRow({
  checked,
  disabled,
  onCheckedChange,
  children,
  className,
  ...row
}: Omit<SettingsRowProps, "htmlFor" | "id"> & {
  checked: boolean;
  disabled?: boolean;
  onCheckedChange: (checked: boolean) => void;
}) {
  const id = useId();
  return (
    <SettingsRow
      className={cn(!disabled && wholeRow, className)}
      htmlFor={id}
      {...row}
    >
      {children}
      <Switch
        id={id}
        checked={checked}
        disabled={disabled}
        onCheckedChange={onCheckedChange}
      />
    </SettingsRow>
  );
}

const isShown = (node: ReactNode): boolean =>
  Array.isArray(node)
    ? node.some(isShown)
    : node !== undefined && node !== null && typeof node !== "boolean";

export function SettingsGroup({
  title,
  description,
  children,
  ...props
}: Omit<ComponentProps<"fieldset">, "title"> & {
  title: ReactNode;
  description?: ReactNode;
}) {
  const id = useId();
  return (
    <fieldset
      aria-labelledby={id}
      data-slot="settings-group"
      data-setting={settingName(title)}
      className="border-border/60 min-w-auto border-b pt-4 pb-1 [&_[data-slot=field]]:min-h-13 [&_[data-slot=field]]:border-0 [&_[data-slot=field]]:py-1.5 [&_[data-slot=field]]:pl-4"
      {...props}
    >
      <p id={id} className="text-body font-medium">
        {title}
      </p>
      {description && (
        <p className="text-meta text-muted-foreground text-pretty">
          {description}
        </p>
      )}
      {children}
    </fieldset>
  );
}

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
      className={cn("min-w-0 wrap-anywhere", className)}
      {...props}
    >
      {title && (
        <FieldLegend className="mb-0">
          <span className="block text-(length:--text-heading) leading-7 font-semibold">
            {title}
          </span>
        </FieldLegend>
      )}
      <div className="flex min-w-0 flex-col gap-2">
        {description && (
          <div>
            <FieldDescription>{description}</FieldDescription>
          </div>
        )}
        {isShown(children) && (
          <div className="@container flex min-w-0 flex-col [&>:last-child]:border-b-0 [&>:not([data-slot=field],[data-slot=settings-group])]:mt-4">
            {children}
          </div>
        )}
      </div>
    </FieldSet>
  );
}
