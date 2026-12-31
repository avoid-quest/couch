import { Spinner, ToggleGroup, ToggleGroupItem } from "@avoid.quest/ui";
import { ChoiceGroup } from "@/components/ChoiceGroup";
import { cn } from "@/lib/utils";
import type { CaptureSource } from "../../../shared/capture";

/**
 * The screens or windows to choose from, as small pictures with their names (the desktop app shows them for its own
 * Couch only); another Couch's page lists their names alone.
 */
export function Pictures({
  label,
  sources,
  isListing,
  value,
  onValueChange,
  disabled,
}: {
  label: "Screens" | "Windows";
  sources?: CaptureSource[];
  isListing: boolean;
  value: string;
  onValueChange: (value: string) => void;
  disabled: boolean;
}) {
  if (!sources)
    return isListing ? (
      <p
        role="status"
        className="flex items-center gap-2 px-1 py-6 text-body text-muted-foreground"
      >
        <Spinner />
        Finding {label.toLowerCase()}…
      </p>
    ) : null;
  if (!sources.length)
    return (
      <p className="px-1 py-6 text-body text-muted-foreground">
        No {label.toLowerCase()} to share.
      </p>
    );
  if (!sources.some((source) => source.thumbnail))
    return (
      <ChoiceGroup
        label={label}
        orientation="vertical"
        value={value}
        disabled={disabled}
        onValueChange={onValueChange}
        options={sources.map((source) => ({ value: source.id, label: source.name }))}
      />
    );
  return (
    <ToggleGroup
      aria-label={label}
      loopFocus={false}
      value={[value]}
      disabled={disabled}
      onValueChange={([next]) => next && onValueChange(next)}
      className="grid max-h-72 w-full grid-cols-2 items-start gap-x-2 gap-y-3 overflow-y-auto rounded-none p-1"
    >
      {sources.map((source) => (
        <ToggleGroupItem
          key={source.id}
          value={source.id}
          title={source.name}
          className="group/picture h-auto min-w-0 flex-col items-stretch justify-start gap-1 rounded-md p-0 text-left font-normal touch:h-auto focus-visible:bg-transparent focus-visible:text-foreground aria-pressed:bg-transparent data-pressed:bg-transparent"
        >
          <span
            className={cn(
              "grid aspect-video place-items-center overflow-hidden rounded-md bg-muted outline-2 outline-offset-2 outline-transparent group-focus-visible/picture:outline-foreground",
              source.id === value && "outline-foreground",
            )}
          >
            {source.thumbnail && (
              <img src={source.thumbnail} alt="" className="size-full object-contain" />
            )}
          </span>
          <span
            className={cn("truncate text-meta", source.id !== value && "text-muted-foreground")}
          >
            {source.name}
          </span>
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}
