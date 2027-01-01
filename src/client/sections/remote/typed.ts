import type { RemoteTextField } from "../../../shared/remote";

/** What one typed for a field on the TV and hasn't sent. Without a `token` the connection was lost since. */
export type Typed = { kind: RemoteTextField["kind"]; token: string | null; text: string };

/**
 * What of it still belongs to the field that is chosen on the TV now: it stays in its own field, and comes back to the
 * same kind of field after a lost connection, which gives every field another token. Another field starts with its own.
 */
export function typedFor(typed: Typed | null, field: RemoteTextField | null): Typed | null {
  if (!typed || !field || typed.token === field.token) return typed;
  return typed.token === null && typed.kind === field.kind
    ? { ...typed, token: field.token }
    : null;
}
