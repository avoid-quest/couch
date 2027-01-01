import { SelectContent } from "@avoid.quest/ui";
import type { ComponentProps } from "react";

export function SelectList(props: ComponentProps<typeof SelectContent>) {
  return (
    <SelectContent align="start" alignItemWithTrigger={false} {...props} />
  );
}
