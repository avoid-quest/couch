import { Hex } from "effect/encoding";

import type {
  Action,
  ClientMessage,
  ServerMessage,
  SessionState,
} from "../../shared/protocol";
import { replyDeadline } from "./reply-deadline";
import { UnansweredError } from "./what-failed";

type Removal = SessionState["queueRemoval"];
type Pending = {
  resolve: (removal: Removal) => void;
  reject: (error: Error) => void;
  timer?: ReturnType<typeof setTimeout>;
};

export function createId() {
  return Hex.encode(crypto.getRandomValues(new Uint8Array(16)));
}

export function createRequests() {
  const pending = new Map<string, Pending>();
  return {
    ask(connection: WebSocket, action: Action, targetDeviceId?: string) {
      const { promise, resolve, reject } = Promise.withResolvers<Removal>();
      const requestId = createId();
      const deadline = replyDeadline(action);
      const timer =
        deadline === undefined
          ? undefined
          : setTimeout(() => {
              pending.delete(requestId);
              reject(
                new UnansweredError(
                  "Couch didn't answer. Look before you try again."
                )
              );
            }, deadline);
      pending.set(requestId, { resolve, reject, timer });
      const message: ClientMessage = {
        type: "command",
        requestId,
        action,
        ...(targetDeviceId ? { targetDeviceId } : {}),
      };
      try {
        connection.send(JSON.stringify(message));
      } catch (error) {
        clearTimeout(timer);
        pending.delete(requestId);
        reject(
          new Error("Couch isn't connected. Try again when it's back.", {
            cause: error,
          })
        );
      }
      return promise;
    },
    answer(message: Extract<ServerMessage, { type: "result" }>) {
      const request = pending.get(message.requestId);
      if (!request) return;
      clearTimeout(request.timer);
      pending.delete(message.requestId);
      if (message.ok) request.resolve(message.removal);
      else
        request.reject(new Error(message.error || "Couch couldn't do that."));
    },
    lose() {
      for (const request of pending.values()) {
        clearTimeout(request.timer);
        request.reject(new UnansweredError("The connection was lost."));
      }
      pending.clear();
    },
  };
}
