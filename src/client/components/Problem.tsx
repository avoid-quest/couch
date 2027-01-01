import { useState, type ComponentProps, type ReactNode } from "react";
import { RotateCcwIcon, TriangleAlertIcon } from "lucide-react";
import { Button } from "@avoid.quest/ui";
import { TRY_AGAIN } from "@/copy";
import { errorText, isGeneric } from "@/error-text";
import { cn } from "@/lib/utils";

// Where something went wrong says so itself (docs/design.md, Messages): white ink and a small sign, never red.

/** In place of a row, a panel or a `page` that didn't load; the rest stays. `children` are other ways on. */
export function DidntLoad({
  title,
  error,
  onRetry,
  page = false,
  first = page,
  children,
  className,
}: {
  /** "Live radio didn't load". */
  title: ReactNode;
  /** Why: Couch's sentence, or what was thrown. */
  error?: unknown;
  onRetry?: () => unknown;
  page?: boolean;
  /** A TV's first focus lands on Try again. */
  first?: boolean;
  children?: ReactNode;
  className?: string;
}) {
  const [isBusy, setIsBusy] = useState(false);
  // The button stays pressable for the focus' sake: a disabled one would lose it.
  const retry = async () => {
    if (isBusy) return;
    setIsBusy(true);
    try {
      await onRetry?.();
    } finally {
      setIsBusy(false);
    }
  };
  return (
    <div
      role="alert"
      className={cn(
        "wrap-anywhere",
        page
          ? "grid place-content-center justify-items-center gap-4 py-24 text-center"
          : "flex min-h-15 flex-wrap items-center justify-between gap-x-6 gap-y-2 rounded-md bg-secondary px-4.5 py-2",
        className,
      )}
    >
      <div className="grid max-w-prose">
        <p className={page ? "text-page font-semibold" : "text-body"}>{title}</p>
        {!!error && (
          <p className={cn("text-muted-foreground", page ? "text-body" : "text-meta")}>
            {errorText(error)}
          </p>
        )}
      </div>
      {(onRetry || children) && (
        <div className={cn("flex flex-wrap gap-2", page && "justify-center")}>
          {onRetry && (
            <Button
              data-page-first={first || undefined}
              variant="secondary"
              aria-busy={isBusy || undefined}
              onClick={() => void retry()}
            >
              <RotateCcwIcon
                aria-hidden="true"
                className={cn(isBusy && "motion-safe:animate-spin [animation-direction:reverse]")}
              />
              {TRY_AGAIN}
            </Button>
          )}
          {children}
        </div>
      )}
    </div>
  );
}

/**
 * One quiet line where it was asked: under a field that is wrong, or at the row of a setting that couldn't be saved.
 * `what` ("Couldn't save the name.") comes before a reason that doesn't say it itself. Without an error it is nothing.
 */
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
  /** Another way on than trying again. */
  children?: ReactNode;
}) {
  if (!error) return null;
  const why = errorText(error);
  return (
    <div
      role="alert"
      className={cn("flex min-w-0 items-start gap-2 text-meta wrap-anywhere", className)}
      {...props}
    >
      <TriangleAlertIcon aria-hidden="true" className="mt-px size-4 shrink-0" />
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1">
        <span>{what && isGeneric(why) ? `${what} ${why}` : why}</span>
        {onRetry && (
          <Button
            type="button"
            variant="link"
            // A finger's room lies over the line, so the line stays as high as its words and beside its sign.
            className="relative h-auto p-0 text-xs touch:after:absolute touch:after:inset-x-0 touch:after:-inset-y-3.5"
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

/** A setting that couldn't be saved, at its row: Try again saves the same choice. A field has its own Save for that. */
export function NotSaved<Value>({
  save,
  what = "Couldn't save this.",
}: {
  save: { error: Error | null; variables: Value | undefined; mutate: (value: Value) => void };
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
