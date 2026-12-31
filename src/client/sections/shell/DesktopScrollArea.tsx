import type { PropsWithChildren } from "react";
import { ScrollArea } from "@avoid.quest/ui";

export default function DesktopScrollArea({
  className,
  scrollId,
  children,
}: PropsWithChildren<{ className: string; scrollId: string }>) {
  return (
    <ScrollArea
      className="app-page-scroll flex min-h-0 min-w-0 flex-1 flex-col"
      viewportClassName={className}
      viewportProps={{ "data-scroll-restoration-id": scrollId }}
    >
      {children}
    </ScrollArea>
  );
}
