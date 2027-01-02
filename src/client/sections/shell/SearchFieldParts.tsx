import { InputGroupAddon, InputGroupButton } from "@avoid.quest/ui";
import { X } from "lucide-react";

export function SearchToken({
  label,
  hint,
  isReached = false,
  onRemove,
}: {
  label: string;
  hint?: string;
  isReached?: boolean;
  onRemove: () => void;
}) {
  return (
    <button
      type="button"
      tabIndex={isReached ? 0 : -1}
      data-search-token
      aria-label={hint ?? `Remove ${label}`}
      title={hint ?? `Remove ${label}`}
      onPointerDown={(event) => event.preventDefault()}
      onClick={onRemove}
      className="text-body bg-primary/17 text-primary hover:bg-primary/25 relative h-8 max-w-32 min-w-11 shrink-0 cursor-pointer rounded-sm px-2.5 after:absolute after:-inset-1.5"
    >
      <span className="block truncate">{label}</span>
    </button>
  );
}

export const ClearField = ({ onClear }: { onClear: () => void }) => (
  // oxlint-disable-next-line shadcn/no-restyle -- The cross is as far from the edge as from the top.
  <InputGroupAddon align="inline-end" className="shrink-0 pr-2">
    <InputGroupButton
      size="icon-sm"
      className="size-9"
      aria-label="Clear search"
      onClick={onClear}
    >
      <X aria-hidden="true" />
    </InputGroupButton>
  </InputGroupAddon>
);
