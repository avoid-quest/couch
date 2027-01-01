import { useEffect, useState } from "react";

import type { RadioGuide, RadioProgrammeDetails } from "../shared/radio";
import { useDurationClock } from "./components/DurationBar";

export function useRadioBoundaryClock(
  guides: RadioGuide[] = [],
  programme?: Pick<RadioProgrammeDetails, "start" | "end" | "expiresAt"> | null
) {
  const [now, setNow] = useState(() => Date.now());
  const turns = [
    programme?.expiresAt,
    programme?.start,
    programme?.end,
    ...guides.flatMap(({ live, programmes }) => [
      live?.expiresAt,
      ...programmes.flatMap(({ start, end }) => [start, end]),
    ]),
  ];
  const next = Math.min(
    ...turns.filter((at): at is number => at !== undefined && at > now)
  );
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- A timer waits for the next show to start or end.
  useEffect(() => {
    if (!Number.isFinite(next)) return;
    const timer = setTimeout(
      () => setNow(Math.max(Date.now(), next)),
      Math.max(0, next - Date.now())
    );
    return () => clearTimeout(timer);
  }, [next]);
  return now;
}

export function useRadioClock(
  guides: RadioGuide[] = [],
  programme?: RadioProgrammeDetails | null
) {
  const progressNow = useDurationClock(!!programme || guides.length > 0);
  return Math.max(progressNow, useRadioBoundaryClock(guides, programme));
}
