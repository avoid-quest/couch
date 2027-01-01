import type {
  Output,
  ServerMessage,
  SessionState,
} from "../src/shared/protocol";
import { createSessionParts } from "../src/shared/session-parts";

const parts = new WeakMap<object, ReturnType<typeof createSessionParts>>();
export function withState(
  socket: object,
  message: ServerMessage
): ServerMessage | { type: "state"; state: SessionState } {
  if (!parts.has(socket)) parts.set(socket, createSessionParts());
  const state = parts.get(socket)!(message);
  return state ? { type: "state", state } : message;
}

export const routes = (outputs: Output[] | undefined) =>
  outputs?.map(({ state: _state, ...output }) => output);
