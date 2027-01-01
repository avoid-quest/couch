import { useEffect, useState } from "react";

import { cn } from "@/lib/utils";
import { formatClock } from "@/time-format";

export function DigitalClock({ className }: { className?: string }) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1_000);
    return () => clearInterval(timer);
  }, []);
  return (
    <time
      className={cn("text-base tabular-nums", className)}
      dateTime={now.toISOString()}
      aria-label="Current time"
    >
      {formatClock(now.getTime())}
    </time>
  );
}
