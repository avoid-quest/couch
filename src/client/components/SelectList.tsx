import type { ComponentProps } from "react";
import { SelectContent } from "@avoid.quest/ui";

/** A Select's list. It hangs at the start of its button on every screen, so what is chosen stays readable above it. */
export function SelectList(props: ComponentProps<typeof SelectContent>) {
  return <SelectContent align="start" alignItemWithTrigger={false} {...props} />;
}
