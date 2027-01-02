import { Progress } from "@avoid.quest/ui";
import { useSyncExternalStore } from "react";

import { ignore } from "@/ignore";
import { cn } from "@/lib/utils";
import { formatRuntime } from "@/time-format";

let now = Date.now();
let timer: ReturnType<typeof setInterval> | undefined;
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  if (!timer) {
    const tick = () => {
      now = Date.now();
      for (const notify of listeners) notify();
    };
    tick();
    timer = setInterval(tick, 15_000);
  }
  return () => {
    listeners.delete(listener);
    if (!listeners.size) {
      clearInterval(timer);
      timer = undefined;
    }
  };
}
const snapshot = () => now;
const inactive = () => ignore;
const inactiveSnapshot = () => 0;
export function useDurationClock(enabled = true) {
  return useSyncExternalStore(
    enabled ? subscribe : inactive,
    enabled ? snapshot : inactiveSnapshot,
    enabled ? snapshot : inactiveSnapshot
  );
}

export function ProgressLine({
  position,
  duration,
  label: told,
  className,
}: {
  position: number;
  duration: number;
  label?: string;
  className?: string;
}) {
  const label =
    told ?? `${formatRuntime(Math.max(0, duration - position))} left`;
  return (
    <div
      className={cn(
        "text-muted-foreground flex w-full max-w-md items-center gap-4 text-sm tabular-nums",
        className
      )}
    >
      <Progress
        className="**:data-[slot=progress-track]:bg-foreground/25 flex-1 **:data-[slot=progress-track]:h-0.5 **:data-[slot=progress-track]:rounded-none"
        value={Math.min(100, Math.max(0, (position / duration) * 100))}
        aria-label={`Playback progress: ${label}`}
      />
      <span className="shrink-0">{label}</span>
    </div>
  );
}
