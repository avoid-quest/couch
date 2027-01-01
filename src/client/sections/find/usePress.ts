import { useLifetime } from "@/lifetime";
import { useStateFor } from "@/state-for";

import type { Props } from "./SearchPanel";

export function usePress(
  { origin, token, connected }: Pick<Props, "origin" | "token" | "connected">,
  onDone: () => void
) {
  const key = JSON.stringify([origin, token, connected]);
  const lifetime = useLifetime(key);
  const [pending, setPending] = useStateFor(key, () => false);
  const press = async (work: () => Promise<boolean>) => {
    if (pending || !lifetime.current) return;
    const { signal } = lifetime.current;
    setPending(true);
    const ok = await work().finally(() => {
      if (!signal.aborted) setPending(false);
    });
    if (ok && !signal.aborted) onDone();
  };
  return { pending, press };
}
