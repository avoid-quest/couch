import { useEffect, useState, type ReactNode } from "react";
import { useLocation } from "@tanstack/react-router";
import { ChevronDown } from "lucide-react";
import { Button, Collapsible, CollapsibleContent, CollapsibleTrigger } from "@avoid.quest/ui";

/** What a section holds for the rare day, folded away under its other rows until one presses it or searches for a row. */
export function Advanced({ children }: { children: ReactNode }) {
  const { setting, __TSR_key: visit } = useLocation({ select: ({ state }) => state });
  const [isOpen, setIsOpen] = useState(!!setting?.advanced);
  useEffect(() => {
    if (setting?.advanced) setIsOpen(true);
  }, [visit]);
  return (
    <Collapsible open={isOpen} onOpenChange={setIsOpen}>
      <CollapsibleTrigger render={<Button variant="ghost" className="group -ml-4.5" />}>
        Advanced
        <ChevronDown aria-hidden="true" className="group-aria-expanded:rotate-180" />
      </CollapsibleTrigger>
      <CollapsibleContent className="flex min-w-0 flex-col gap-8 pt-2">
        {children}
      </CollapsibleContent>
    </Collapsible>
  );
}
