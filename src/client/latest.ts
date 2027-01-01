import { useLayoutEffect, useRef } from "react";

export function useLatest<T>(value: T) {
  const latest = useRef(value);
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- Handlers that outlive a render read the newest value from here.
  useLayoutEffect(() => {
    latest.current = value;
  });
  return latest;
}
