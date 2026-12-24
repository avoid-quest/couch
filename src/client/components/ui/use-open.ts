import { useState } from "react";
import { useCloseOnBack } from "@avoid.quest/ui/use-close-on-back";

/** The open state of a Radix dialog or sheet, the page's or its own, which Back closes too. */
export function useOpen({
  open,
  defaultOpen = false,
  onOpenChange,
}: {
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const [own, setOwn] = useState(defaultOpen);
  const change = (next: boolean) => {
    setOwn(next);
    onOpenChange?.(next);
  };
  useCloseOnBack(open ?? own, () => change(false));
  return { open: open ?? own, onOpenChange: change };
}
