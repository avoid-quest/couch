import type { ComponentProps } from "react";
import { Button } from "@avoid.quest/ui";
import type { Listening } from "./useListening";

/** Join, or Leave while this device listens. */
export function ListenButton({
  listening: { button, isListening },
  onLeft,
  ...props
}: {
  listening: Listening;
  onLeft?: () => void;
} & Pick<ComponentProps<typeof Button>, "className" | "size" | "autoFocus">) {
  if (!button) return null;
  const { label, isPending, disabled, press } = button;
  return (
    <Button
      {...props}
      data-page-first
      variant={isListening ? "secondary" : "default"}
      // Disabled it would lose the focus.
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
