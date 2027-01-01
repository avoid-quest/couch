import { Predicate } from "effect";
import { SecureRandom } from "effect/crypto";

import type { ServerMessage } from "../shared/protocol";
import {
  isRemoteField,
  remoteFields,
  type RemoteTextField,
  type TextFocus,
} from "../shared/remote";

const isTextFocus = (value: unknown): value is TextFocus =>
  Predicate.isObject(value) &&
  isRemoteField(value.kind) &&
  typeof value.token === "string" &&
  /^[\w-]{1,80}$/.test(value.token) &&
  typeof value.value === "string" &&
  value.value.length <= remoteFields[value.kind].maxLength &&
  !/[\u0000-\u001f\u007f]/.test(value.value);

export function createTvRemote<Socket>({
  current,
  send,
  changed,
}: {
  current: (socket: Socket) => boolean;
  send: (socket: Socket, message: ServerMessage) => void;
  changed: () => void;
}) {
  const fields = new Map<Socket, RemoteTextField>();
  const requests = new Map<
    string,
    { socket: Socket; finish: (error?: string) => void }
  >();
  const field = (socket: Socket | undefined) =>
    socket && current(socket) ? (fields.get(socket) ?? null) : null;
  return {
    field,
    receive(socket: Socket, message: string) {
      let value: unknown;
      try {
        value = JSON.parse(message);
      } catch {
        return false;
      }
      if (!Predicate.isObject(value)) return false;
      if (value.type === "textFocus") {
        if (!current(socket)) return true;
        const { field: focus } = value;
        if (isTextFocus(focus))
          fields.set(socket, {
            kind: focus.kind,
            token: focus.token,
            value: focus.value,
            ...remoteFields[focus.kind],
          });
        else fields.delete(socket);
        changed();
        return true;
      }
      if (value.type === "textResult") {
        const request =
          typeof value.requestId === "string"
            ? requests.get(value.requestId)
            : undefined;
        if (request?.socket === socket)
          request.finish(
            current(socket) && value.ok === true
              ? undefined
              : "The TV moved on. Choose the field on it again."
          );
        return true;
      }
      return false;
    },
    text(socket: Socket, token: string, text: string, submit: boolean) {
      const focused = field(socket);
      if (!focused || token !== focused.token)
        return Promise.reject(
          new Error("The TV moved on. Choose the field on it again.")
        );
      if (text.length > focused.maxLength || (submit && !focused.submit))
        return Promise.reject(
          new Error(
            `Use at most ${focused.maxLength} characters for ${focused.label}.`
          )
        );
      return new Promise<void>((resolve, reject) => {
        const requestId = SecureRandom.uuidV4Unsafe();
        const finish = (error?: string) => {
          clearTimeout(timer);
          requests.delete(requestId);
          if (error) reject(new Error(error));
          else resolve();
        };
        const timer = setTimeout(
          () =>
            finish(
              "The TV didn't answer. Look at what it shows, then try again."
            ),
          3000
        );
        requests.set(requestId, { socket, finish });
        try {
          send(socket, { type: "text", requestId, token, text, submit });
        } catch {
          finish("The TV isn't connected. Try again when it's back.");
        }
      });
    },
    close(socket?: Socket) {
      const focused = !socket || fields.delete(socket);
      if (!socket) fields.clear();
      for (const request of [...requests.values()])
        if (!socket || request.socket === socket)
          request.finish(
            "The TV isn't connected. When it's back, choose the field again."
          );
      if (focused) changed();
    },
  };
}
