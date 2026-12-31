import type { Domain } from "./protocol";

/** Core's lists that Saved shows as one, in one order. */
export const keptKinds = ["later", "provider", "radio", "list"] as const;
export type KeptKind = (typeof keptKinds)[number];
/** What one can take things out of: those lists, Played and Continue. */
export const savedKinds = [...keptKinds, "played", "continue"] as const;
export type SavedKind = (typeof savedKinds)[number];

/** What says that one of them changed, to every page (`Domain`), whose queries are named by it. */
export const savedDomains = {
  later: "for-later",
  provider: "providers",
  radio: "radio",
  list: "playlists",
  played: "progress",
  continue: "progress",
} as const satisfies Record<SavedKind, Domain>;

/** One thing in Saved. */
export type KeptId = { kind: KeptKind; id: string };
/** Puts one thing in Saved right above another (-1), or right under it (1). */
export type SavedMove = { item: KeptId; past: KeptId; by: -1 | 1 };

const isSame = (one: KeptId | undefined, other: KeptId) =>
  one?.kind === other.kind && one.id === other.id;
/**
 * The order with one move in. It says what stood beside it, not where, so that two people who move things at once each
 * keep theirs; what is on that side already stays where it is. Undefined when either is gone.
 */
export function moved<T>(
  order: T[],
  { item, past, by }: SavedMove,
  idOf: (one: T) => KeptId | undefined,
): T[] | undefined {
  const from = order.findIndex((one) => isSame(idOf(one), item));
  const to = order.findIndex((one) => isSame(idOf(one), past));
  const one = order[from];
  if (!one || to < 0) return;
  const isThere = by < 0 ? from <= to : from >= to;
  return isThere ? order : order.toSpliced(from, 1).toSpliced(to, 0, one);
}
