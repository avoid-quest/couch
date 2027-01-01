import type { RemoteTextField } from "../../../shared/remote";

export type Typed = {
  kind: RemoteTextField["kind"];
  token: string | null;
  text: string;
};

export function typedFor(
  typed: Typed | null,
  field: RemoteTextField | null
): Typed | null {
  if (!typed || !field || typed.token === field.token) return typed;
  return typed.token === null && typed.kind === field.kind
    ? { ...typed, token: field.token }
    : null;
}
