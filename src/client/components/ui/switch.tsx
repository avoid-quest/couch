import * as React from "react";
import { cn } from "@/lib/utils";
import { Switch as SwitchPrimitive } from "radix-ui";

/**
 * Couch's one toggle, sized to weigh as much as a row's segmented choices beside it. On is ink with a dark thumb; off is a quiet track with an ink thumb. A pointer brightens the track (Design → Hover).
 */
function Switch({ className, ...props }: React.ComponentProps<typeof SwitchPrimitive.Root>) {
  return (
    <SwitchPrimitive.Root
      data-slot="switch"
      className={cn(
        "peer group/switch relative inline-flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition-colors motion-reduce:transition-none outline-none after:absolute after:-inset-x-3 after:-inset-y-2 touch:after:-inset-y-3.5 aria-invalid:ring-2 aria-invalid:ring-destructive/40 data-[state=checked]:bg-primary data-[state=checked]:enabled:hover:bg-primary/85 data-[state=unchecked]:bg-input data-[state=unchecked]:enabled:hover:bg-foreground/25 data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50",
        className,
      )}
      {...props}
    >
      <SwitchPrimitive.Thumb
        data-slot="switch-thumb"
        className="pointer-events-none block size-4 rounded-full transition-transform motion-reduce:transition-none data-[state=checked]:translate-x-4 data-[state=checked]:bg-primary-foreground data-[state=unchecked]:translate-x-0 data-[state=unchecked]:bg-foreground"
      />
    </SwitchPrimitive.Root>
  );
}

export { Switch };
