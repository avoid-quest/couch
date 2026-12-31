import type { ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { Button, Collapsible, CollapsibleContent, CollapsibleTrigger } from "@avoid.quest/ui";

/** What a section holds for the rare day, folded away under its other rows. */
export function Advanced({ children }: { children: ReactNode }) {
  return (
    <Collapsible>
      <CollapsibleTrigger render={<Button variant="ghost" className="group -ml-3.5" />}>
        Advanced
        <ChevronDown aria-hidden="true" className="group-aria-expanded:rotate-180" />
      </CollapsibleTrigger>
      <CollapsibleContent className="flex min-w-0 flex-col gap-8 pt-2">
        {children}
      </CollapsibleContent>
    </Collapsible>
  );
}
