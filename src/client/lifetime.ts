import { useEffect, useRef } from "react";

export function useLifetime(key: string) {
  const lifetime = useRef<AbortController | null>(null);
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- What somebody asked for ends with the page, the connection or the Couch they asked.
  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    return () => controller.abort();
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Another key is another lifetime.
  }, [key]);
  return lifetime;
}
