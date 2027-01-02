import type { UpdateState } from "../../shared/updates";

export const updatePath = (
  action: "" | "/check" | "/install" | "/channel",
  id: string
) => `/api/updates${action}?device=${encodeURIComponent(id)}`;
export const activeState = (state?: UpdateState) =>
  !!state && ["checking", "downloading", "installing"].includes(state.status);
export const interval = 1_500;
export const idleInterval = 30_000;

export async function pause(signal: AbortSignal) {
  signal.throwIfAborted();
  const { promise, resolve } = Promise.withResolvers<void>();
  const timer = setTimeout(resolve, interval);
  const stop = () => resolve();
  signal.addEventListener("abort", stop, { once: true });
  await promise;
  clearTimeout(timer);
  signal.removeEventListener("abort", stop);
  signal.throwIfAborted();
}
