import { X } from "lucide-react";
import { InputGroupAddon, InputGroupButton } from "@avoid.quest/ui";

/** What the field is narrowed to. A press takes it away. */
export function SearchToken({
  label,
  hint = `Remove ${label}`,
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
      // Backspace takes it away; a remote has none, and goes to it.
      tabIndex={isReached ? 0 : -1}
      data-search-token
      aria-label={hint}
      title={hint}
      onPointerDown={(event) => event.preventDefault()}
      onClick={onRemove}
      className="relative h-8 max-w-32 min-w-11 shrink-0 cursor-pointer rounded-sm after:absolute after:-inset-1.5 bg-white/17 px-2.5 text-body text-white hover:bg-white/25"
    >
      <span className="block truncate">{label}</span>
    </button>
  );
}

export const ClearField = ({ onClear }: { onClear: () => void }) => (
  <InputGroupAddon align="inline-end" className="shrink-0 pr-2">
    <InputGroupButton size="icon-sm" className="size-9" aria-label="Clear search" onClick={onClear}>
      <X aria-hidden="true" />
    </InputGroupButton>
  </InputGroupAddon>
);
