import { Button, DidntLoad as Missing } from "@avoid.quest/ui";
import { TriangleAlertIcon } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";

import { TRY_AGAIN } from "@/copy";
import { errorText, isGeneric } from "@/error-text";
import { cn } from "@/lib/utils";

export function DidntLoad({
  error,
  page = false,
  first = page,
  ...props
}: Omit<
  ComponentProps<typeof Missing>,
  "reason" | "retryProps" | "titleClassName"
> & {
  error?: unknown;
  first?: boolean;
}) {
  return (
    <Missing
      {...props}
      page={page}
      reason={!!error && errorText(error)}
      retryProps={{ "data-page-first": first || undefined }}
      titleClassName={page ? "text-page" : undefined}
    />
  );
}

export function Problem({
  what,
  error,
  onRetry,
  children,
  className,
  ...props
}: Omit<ComponentProps<"div">, "children"> & {
  what?: string;
  error?: unknown;
  onRetry?: () => unknown;
  children?: ReactNode;
}) {
  if (!error) return null;
  const why = errorText(error);
  return (
    <div
      role="alert"
      className={cn(
        "text-meta flex min-w-0 items-start gap-2 wrap-anywhere",
        className
      )}
      {...props}
    >
      <TriangleAlertIcon aria-hidden="true" className="mt-px size-4 shrink-0" />
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1">
        <span>{what && isGeneric(why) ? `${what} ${why}` : why}</span>
        {onRetry && (
          <Button
            type="button"
            variant="link"
            className="touch:after:absolute touch:after:inset-x-0 touch:after:-inset-y-3.5 relative h-auto p-0 text-xs"
            onClick={() => void onRetry()}
          >
            {TRY_AGAIN}
          </Button>
        )}
        {children}
      </div>
    </div>
  );
}

export function NotSaved<Value>({
  save,
  what = "Couldn't save this.",
}: {
  save: {
    error: Error | null;
    variables: Value | undefined;
    mutate: (value: Value) => void;
  };
  what?: string;
}) {
  const { error, variables, mutate } = save;
  return (
    <Problem
      what={what}
      error={error}
      onRetry={variables === undefined ? undefined : () => mutate(variables)}
    />
  );
}
