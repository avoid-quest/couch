import type {
  Output,
  ServerMessage,
  SessionState,
} from "../src/shared/protocol";
import { createSessionParts } from "../src/shared/session-parts";
import { present } from "./values.fixture";

const parts = new WeakMap<object, ReturnType<typeof createSessionParts>>();
export type WholeMessage =
  | ServerMessage
  | { type: "state"; state: SessionState };

export function withState(
  socket: object,
  message: ServerMessage
): WholeMessage {
  if (!parts.has(socket)) parts.set(socket, createSessionParts());
  const state = present(parts.get(socket))(message);
  return state ? { type: "state", state } : message;
}

export const routes = (outputs: Output[] | undefined) =>
  outputs?.map(({ state: _state, ...output }) => output);
