import { cn } from "@/lib/utils";
import { useNow } from "@/now";
import { formatClock } from "@/time-format";

export function DigitalClock({ className }: { className?: string }) {
  const now = useNow(0);
  return (
    <time
      className={cn("text-base tabular-nums", className)}
      dateTime={new Date(now).toISOString()}
      aria-label="Current time"
    >
      {formatClock(now)}
    </time>
  );
}
