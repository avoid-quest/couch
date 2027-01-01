import { Button } from "@avoid.quest/ui";
import type { ComponentProps } from "react";

import type { Listening } from "./useListening";

export function ListenButton({
  listening: { button, isListening },
  onLeft,
  ...props
}: {
  listening: Listening;
  onLeft?: () => void;
} & Pick<ComponentProps<typeof Button>, "className" | "autoFocus">) {
  if (!button) return null;
  const { label, isPending, disabled, press } = button;
  return (
    <Button
      {...props}
      data-page-first
      variant={isListening ? "secondary" : "default"}
      aria-disabled={isPending || undefined}
      aria-busy={isPending || undefined}
      disabled={disabled}
      onClick={async () => {
        if ((await press()) && isListening) onLeft?.();
      }}
    >
      {label}
    </Button>
  );
}
