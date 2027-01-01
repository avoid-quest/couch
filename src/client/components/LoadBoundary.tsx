import { LoadBoundary as Boundary } from "@avoid.quest/ui";
import type { ComponentProps, ReactNode } from "react";

import { logFailure } from "@/log";

import { DidntLoad } from "./Problem";

export function LoadBoundary({
  title,
  page,
  renderError,
  onError,
  ...props
}: Pick<ComponentProps<typeof Boundary>, "children" | "fallback"> & {
  title: string;
  page?: boolean;
  renderError?: (content: ReactNode) => ReactNode;
  onError?: (error: unknown) => void;
}) {
  return (
    <Boundary
      {...props}
      onError={(error, info) => {
        logFailure(error, info.componentStack);
        onError?.(error);
      }}
      renderFailed={(error, onRetry) => {
        if (onError) return null;
        const words = (
          <DidntLoad
            page={page}
            title={title}
            error={error}
            onRetry={onRetry}
          />
        );
        return renderError ? renderError(words) : words;
      }}
    />
  );
}
