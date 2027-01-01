import { useState } from "react";

export function useOnce<T>(make: () => T) {
  // oxlint-disable-next-line react/hook-use-state -- What is made once is never set again.
  const [made] = useState(make);
  return made;
}
