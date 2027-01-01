import type { ComponentProps } from "react";
import { SelectContent } from "@avoid.quest/ui";

export function SelectList(props: ComponentProps<typeof SelectContent>) {
  return (
    <SelectContent align="start" alignItemWithTrigger={false} {...props} />
  );
}
