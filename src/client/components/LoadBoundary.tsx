import { LoadBoundary as Boundary } from "@avoid.quest/ui";
import type { ComponentProps, ReactNode } from "react";

import { DidntLoad } from "./Problem";

export function LoadBoundary({
  title,
  page,
  wrapError = (message) => message,
  onError,
  ...props
}: Pick<ComponentProps<typeof Boundary>, "children" | "fallback"> & {
  title: string;
  page?: boolean;
  wrapError?: (content: ReactNode) => ReactNode;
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
          : wrapError(
              <DidntLoad
                page={page}
                title={title}
                error={error}
                onRetry={onRetry}
              />
            )
      }
    />
  );
}
