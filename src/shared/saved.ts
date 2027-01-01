import type { Domain } from "./protocol";

export const keptKinds = ["later", "provider", "radio", "list"] as const;
export type KeptKind = (typeof keptKinds)[number];
export const savedKinds = [...keptKinds, "played", "continue"] as const;
export type SavedKind = (typeof savedKinds)[number];

export const savedDomains = {
  later: "for-later",
  provider: "providers",
  radio: "radio",
  list: "playlists",
  played: "progress",
  continue: "progress",
} as const satisfies Record<SavedKind, Domain>;

export type KeptId = { kind: KeptKind; id: string };
export type SavedMove = { item: KeptId; past: KeptId; by: -1 | 1 };

const isSame = (one: KeptId | undefined, other: KeptId) =>
  one?.kind === other.kind && one.id === other.id;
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
