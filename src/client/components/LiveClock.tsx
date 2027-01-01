import { formatMediaDuration } from "@avoid.quest/ui";

import { coreNow } from "@/core-clock";
import { useNow } from "@/now";

export function LiveClock({ startedAt }: { startedAt?: number }) {
  const now = useNow(startedAt, 1_000, coreNow);
  return (
    <span className="whitespace-nowrap tabular-nums">
      Live
      {startedAt === undefined
        ? ""
        : `, ${formatMediaDuration(Math.max(0, now - startedAt) / 1000)}`}
    </span>
  );
}
