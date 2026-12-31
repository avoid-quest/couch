import type { ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@avoid.quest/ui";
import { ChoiceGroup } from "@/components/ChoiceGroup";
import { cn } from "@/lib/utils";
import type { LiveVideoFrameRate, LiveVideoQuality } from "../../../shared/live-input";
import { frameRates, qualityLabels } from "./share";

/** What is rare, one press further: its name and what it is set to. */
export function Fold({
  label,
  value,
  children,
}: {
  label: string;
  value?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Collapsible>
      <CollapsibleTrigger className="group flex min-h-11 w-full cursor-pointer items-center justify-between gap-3 rounded-md px-1 text-left text-body">
        {label}
        <span className="flex min-w-0 items-center gap-1 text-meta text-muted-foreground tabular-nums">
          <span className="truncate">{value}</span>
          <ChevronDown
            aria-hidden="true"
            className="size-4 shrink-0 group-aria-expanded:rotate-180"
          />
        </span>
      </CollapsibleTrigger>
      <CollapsibleContent className="grid gap-1 pb-2">{children}</CollapsibleContent>
    </Collapsible>
  );
}

/** A name beside its control. */
export function Setting({
  label,
  htmlFor,
  help,
  children,
}: {
  label: string;
  htmlFor?: string;
  help?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div data-nav-row className="flex min-h-11 items-center justify-between gap-3 px-1 py-1">
      <div className="grid min-w-0">
        <label htmlFor={htmlFor} className={cn("text-body", htmlFor && "cursor-pointer")}>
          {label}
        </label>
        {help && <p className="text-meta text-muted-foreground">{help}</p>}
      </div>
      {children}
    </div>
  );
}

/** The picture's largest resolution and the most frames a second it asks for; the screen and the encoder may give fewer. */
export function Quality({
  quality,
  frameRate,
  disabled,
  onQuality,
  onFrameRate,
}: {
  quality: LiveVideoQuality;
  frameRate: LiveVideoFrameRate;
  disabled?: boolean;
  onQuality: (value: LiveVideoQuality) => void;
  onFrameRate: (value: LiveVideoFrameRate) => void;
}) {
  return (
    <Fold label="Quality" value={`${qualityLabels[quality]}, ${frameRate} FPS`}>
      <ChoiceGroup
        label="Picture"
        className="grid w-full grid-cols-3"
        value={quality}
        disabled={disabled}
        onValueChange={onQuality}
        options={[
          { value: "720p", label: qualityLabels["720p"] },
          { value: "1080p", label: qualityLabels["1080p"] },
          { value: "original", label: qualityLabels.original },
        ]}
      />
      <ChoiceGroup
        label="Frame rate"
        className="grid w-full grid-cols-3"
        value={String(frameRate)}
        disabled={disabled}
        onValueChange={(value) => {
          const next = frameRates.find((rate) => String(rate) === value);
          if (next) onFrameRate(next);
        }}
        options={frameRates.map((rate) => ({ value: String(rate), label: `${rate} FPS` }))}
      />
    </Fold>
  );
}
