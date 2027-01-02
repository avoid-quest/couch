import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@avoid.quest/ui";
import { ChevronDown } from "lucide-react";
import type { ReactNode } from "react";

import { ChoiceGroup } from "@/components/ChoiceGroup";
import { cn } from "@/lib/utils";

import type {
  LiveVideoFrameRate,
  LiveVideoQuality,
} from "../../../shared/live-input";
import { frameRates, qualityLabels } from "./share";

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
      {/* oxlint-disable-next-line shadcn/no-restyle -- Its focus ring has round corners; a trigger has no shape of its own. */}
      <CollapsibleTrigger className="group flex min-h-11 w-full cursor-pointer items-center rounded-md">
        <span className="text-body flex min-w-0 flex-1 items-center justify-between gap-3 px-1 text-left">
          {label}
          <span className="text-meta text-muted-foreground flex min-w-0 items-center gap-1 tabular-nums">
            <span className="truncate">{value}</span>
            <ChevronDown
              aria-hidden="true"
              className="size-4 shrink-0 group-aria-expanded:rotate-180"
            />
          </span>
        </span>
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className="grid gap-1 pb-2">{children}</div>
      </CollapsibleContent>
    </Collapsible>
  );
}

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
    <div
      data-nav-row
      className="flex min-h-11 items-center justify-between gap-3 px-1 py-1"
    >
      <div className="grid min-w-0">
        <label
          htmlFor={htmlFor}
          className={cn("text-body", htmlFor && "cursor-pointer")}
        >
          {label}
        </label>
        {help && <p className="text-meta text-muted-foreground">{help}</p>}
      </div>
      {children}
    </div>
  );
}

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
        options={frameRates.map((rate) => ({
          value: String(rate),
          label: `${rate} FPS`,
        }))}
      />
    </Fold>
  );
}
