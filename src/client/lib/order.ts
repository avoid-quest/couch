function moveItem<T>(items: T[], from: number, to: number): T[] {
  const next = items.slice();
  const [moved] = next.splice(from, 1);
  if (moved !== undefined) next.splice(to, 0, moved);
  return next;
}

// The reorder gesture at handler level: both ids must belong to the list and
// differ, otherwise nothing moved and the caller persists nothing.
export function reorderedIds<T>(
  items: T[],
  id: (item: T) => string,
  activeId: string,
  overId: string,
): T[] | null {
  const from = items.findIndex((item) => id(item) === activeId),
    to = items.findIndex((item) => id(item) === overId);
  return from < 0 || to < 0 || from === to ? null : moveItem(items, from, to);
}

// Optimistic display order: applied while it names every loaded item, so a
// half-known order (an item added elsewhere) falls back to the server order.
export function applyIdOrder<T>(
  items: T[],
  order: string[] | undefined,
  id: (item: T) => string,
): T[] {
  if (!order) return items;
  const byId = new Map<string, T>(items.map((item) => [id(item), item]));
  const ordered = order.map((key) => byId.get(key)).filter((item): item is T => item !== undefined);
  return ordered.length === items.length ? ordered : items;
}
