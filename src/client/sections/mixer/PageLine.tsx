import { Button } from "@avoid.quest/ui";
import type { ComponentProps } from "react";

import { cn } from "@/lib/utils";

// oxlint-disable-next-line shadcn/no-restyle -- Its words start where those of the lines around it do; kit keeps more room.
const line = "h-auto min-h-11 w-full justify-start px-1 text-left";

export function PageLine({
  className,
  ...props
}: Omit<ComponentProps<typeof Button>, "className"> & { className?: string }) {
  return <Button variant="ghost" className={cn(line, className)} {...props} />;
}
