import {
  Button,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@avoid.quest/ui";
import { useLocation } from "@tanstack/react-router";
import { ChevronDown } from "lucide-react";
import { useState, type ReactNode } from "react";

export function Advanced({ children }: { children: ReactNode }) {
  const { setting, __TSR_key: visit } = useLocation({
    select: ({ state }) => state,
  });
  const [isOpen, setIsOpen] = useState(!!setting?.advanced);
  const [shownVisit, setShownVisit] = useState(visit);
  if (shownVisit !== visit) {
    setShownVisit(visit);
    if (setting?.advanced) setIsOpen(true);
  }
  return (
    <Collapsible open={isOpen} onOpenChange={setIsOpen}>
      <CollapsibleTrigger
        render={<Button variant="ghost" className="group -ml-4.5" />}
      >
        Advanced
        <ChevronDown
          aria-hidden="true"
          className="group-aria-expanded:rotate-180"
        />
      </CollapsibleTrigger>
      <CollapsibleContent className="min-w-0">
        <div className="flex min-w-0 flex-col gap-8 pt-2">{children}</div>
      </CollapsibleContent>
    </Collapsible>
  );
}
