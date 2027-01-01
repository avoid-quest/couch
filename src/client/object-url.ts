import { useLayoutEffect, useState } from "react";

export function useObjectUrl(blob: Blob | null | undefined) {
  const [made, setMade] = useState<{ blob: Blob; url: string }>();
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- The browser keeps a picture's address until it is given back.
  useLayoutEffect(() => {
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    // oxlint-disable-next-line react/set-state-in-effect -- The address has to be made and given back in one place.
    setMade({ blob, url });
    return () => URL.revokeObjectURL(url);
  }, [blob]);
  return made?.blob === blob ? made?.url : undefined;
}
