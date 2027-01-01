import type { ComponentProps, ReactNode } from "react";
import { LoadBoundary as Boundary } from "@avoid.quest/ui";
import { DidntLoad } from "./Problem";

/** Catches a part that failed to load (offline, or after an update) and lets the user try again without losing the page. */
export function LoadBoundary({
  title,
  page,
  wrapError = (message) => message,
  onError,
  ...props
}: Pick<ComponentProps<typeof Boundary>, "children" | "fallback"> & {
  title: string;
  page?: boolean;
  /** Wraps the failure message inside a panel's own surface when needed. */
  wrapError?: (content: ReactNode) => ReactNode;
  /** Handles the failure elsewhere (for example, a notice line when a dialog couldn't open) instead of drawing inline. */
  onError?: (error: unknown) => void;
}) {
  return (
    <Boundary
      {...props}
      onError={(error, info) => {
        console.error(error, info.componentStack);
        onError?.(error);
      }}
      renderFailed={(error, onRetry) =>
        onError
          ? null
          : wrapError(<DidntLoad page={page} title={title} error={error} onRetry={onRetry} />)
      }
    />
  );
}
