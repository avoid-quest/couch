import { Children, type ComponentProps, type ReactNode } from "react";
import { CircleAlert } from "lucide-react";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldLabel,
  FieldLegend,
  FieldSet,
  FieldTitle,
} from "@/components/ui/field";
import { cn } from "@/lib/utils";

/** A setting's problem, under its row's description (docs/design.md, Problems): its words in ink, red only its icon. */
export function SettingsProblem({ children }: { children: ReactNode }) {
  return (
    <span className="flex items-start gap-1.5 text-foreground">
      <CircleAlert
        aria-hidden="true"
        className="mt-[0.1em] size-[1.1em] shrink-0 text-destructive"
      />
      <span className="min-w-0">{children}</span>
    </span>
  );
}

/**
 * A label with its one-line description on the left and its control at the right, divided from the next row. A control too
 * wide to sit beside the label wraps under it.
 */
export function SettingsRow({
  label,
  htmlFor,
  description,
  children,
  className,
  ...props
}: Omit<ComponentProps<"div">, "children"> & {
  label: ReactNode;
  htmlFor?: string;
  description?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <Field
      className={cn(
        "min-h-16 flex-row flex-wrap items-center justify-between gap-x-8 gap-y-3 border-b border-border py-3 *:w-auto",
        className,
      )}
      {...props}
    >
      {/* A lone label takes only its own width, so a wide control still fits beside it. */}
      <FieldContent
        className={cn(
          "min-w-0 gap-0.5 [overflow-wrap:anywhere]",
          description ? "basis-60" : "basis-auto",
        )}
      >
        {htmlFor ? (
          <FieldLabel htmlFor={htmlFor} className={cn("items-center", labelLine)}>
            {label}
          </FieldLabel>
        ) : (
          <FieldTitle className={cn("min-w-0", labelLine)}>{label}</FieldTitle>
        )}
        {description && (
          <FieldDescription className="max-w-[46ch] text-meta text-pretty">
            {description}
          </FieldDescription>
        )}
      </FieldContent>
      {Children.toArray(children).length > 0 && (
        <div className="flex min-h-8 max-w-full min-w-0 flex-wrap items-center gap-2">
          {children}
        </div>
      )}
    </Field>
  );
}

const labelLine = "text-body font-medium";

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
    <FieldSet className={cn("min-w-0 gap-2 [overflow-wrap:anywhere]", className)} {...props}>
      {title && (
        <FieldLegend className="mb-0 data-[variant=legend]:text-heading font-medium">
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
        <div className="@container flex min-w-0 flex-col [&>:not([data-slot=field])]:mt-4">
          {children}
        </div>
      )}
    </FieldSet>
  );
}
