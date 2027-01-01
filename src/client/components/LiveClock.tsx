import { useEffect, useState } from "react";
import { formatMediaDuration } from "@avoid.quest/ui";
import { coreNow } from "@/core-clock";

/** Only this label ticks. Joining, reconnecting and capture restarts keep Core's publication time. */
export function LiveClock({ startedAt }: { startedAt?: number }) {
  const [now, setNow] = useState(coreNow);
  useEffect(() => {
    if (startedAt === undefined) return;
    setNow(coreNow());
    const timer = setInterval(() => setNow(coreNow()), 1000);
    return () => clearInterval(timer);
  }, [startedAt]);
  return (
    <span className="whitespace-nowrap tabular-nums">
      Live
      {startedAt === undefined
        ? ""
        : `, ${formatMediaDuration(Math.max(0, now - startedAt) / 1000)}`}
    </span>
  );
}
