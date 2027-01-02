import { Spinner, ToggleGroup, ToggleGroupItem } from "@avoid.quest/ui";

import { ChoiceGroup } from "@/components/ChoiceGroup";
import { cn } from "@/lib/utils";

import type { CaptureSource } from "../../../shared/capture";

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
      <output className="text-body text-muted-foreground flex items-center gap-2 px-1 py-6">
        <Spinner />
        Finding {label.toLowerCase()}…
      </output>
    ) : null;
  if (!sources.length)
    return (
      <p className="text-body text-muted-foreground px-1 py-6">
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
        options={sources.map((source) => ({
          value: source.id,
          label: source.name,
        }))}
      />
    );
  return (
    <div className="max-h-72 overflow-y-auto p-1">
      <ToggleGroup
        required
        aria-label={label}
        loopFocus={false}
        value={value}
        disabled={disabled}
        onValueChange={onValueChange}
        // oxlint-disable-next-line shadcn/no-restyle -- Two rows stand further apart than two pictures, as each has its name below.
        className="grid w-full grid-cols-2 items-start gap-y-3"
      >
        {sources.map((source) => (
          <ToggleGroupItem
            key={source.id}
            value={source.id}
            title={source.name}
            // oxlint-disable-next-line shadcn/no-restyle -- A picture with its name is the choice, without the room of a button.
            className="group/picture touch:h-auto focus-visible:text-foreground h-auto min-w-0 flex-col items-stretch justify-start p-0 text-left focus-visible:bg-transparent"
          >
            <span
              className={cn(
                "bg-secondary group-focus-visible/picture:outline-foreground grid aspect-video place-items-center overflow-hidden rounded-md outline-2 outline-offset-2 outline-transparent",
                source.id === value && "outline-foreground"
              )}
            >
              {source.thumbnail && (
                <img
                  src={source.thumbnail}
                  alt=""
                  className="size-full object-contain"
                />
              )}
            </span>
            <span
              className={cn(
                "text-meta truncate",
                source.id !== value && "text-muted-foreground"
              )}
            >
              {source.name}
            </span>
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </div>
  );
}
