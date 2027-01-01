import { useEffect } from "react";

import { useStateFor } from "./state-for";

const wallClock = () => Date.now();

export function useNow(since?: number, every = 1_000, read = wallClock) {
  const [now, setNow] = useStateFor(since, read);
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- A timer follows the clock while something counts.
  useEffect(() => {
    if (since === undefined) return;
    const timer = setInterval(() => setNow(read()), every);
    return () => clearInterval(timer);
  }, [since, every, read, setNow]);
  return now;
}
