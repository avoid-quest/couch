import { SecureRandom } from "effect/crypto";

import type { DisplayAction, DisplayState } from "../shared/display";

export function createNativeDisplay(
  send?: (requestId: string, action: DisplayAction) => void
) {
  let pending: {
    id: string;
    resolve: (state: DisplayState) => void;
    reject: (error: Error) => void;
    timer: ReturnType<typeof setTimeout>;
  } | null = null;
  const fail = (message: string) => {
    if (pending) {
      clearTimeout(pending.timer);
      pending.reject(new Error(message));
      pending = null;
    }
  };
  return {
    request(action: DisplayAction): Promise<DisplayState> {
      if (!send)
        return Promise.reject(new Error("Only on Couch for Linux TVs."));
      if (pending)
        return Promise.reject(
          new Error("The screen is still changing. Try again in a moment.")
        );
      const { promise, resolve, reject } =
        Promise.withResolvers<DisplayState>();
      const id = SecureRandom.uuidV4Unsafe();
      pending = {
        id,
        resolve,
        reject,
        timer: setTimeout(
          () => fail("The screen didn't answer. It goes back by itself."),
          5_000
        ),
      };
      try {
        send(id, action);
      } catch {
        fail("Couch can't reach the screen right now. Try again.");
      }
      return promise;
    },
    receive(message: {
      requestId: string;
      state?: DisplayState;
      error?: string;
    }) {
      if (!pending || pending.id !== message.requestId) return;
      if (message.error || !message.state) {
        fail(message.error ?? "The screen didn't answer. Try again.");
        return;
      }
      const current = pending;
      pending = null;
      clearTimeout(current.timer);
      current.resolve(message.state);
    },
    close() {
      fail("The Couch app is closed. Open it again.");
    },
  };
}
