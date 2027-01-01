export function makeRoom(cache: Map<string, unknown>, limit: number) {
  for (const oldest of cache.keys()) {
    if (cache.size < limit) return;
    cache.delete(oldest);
  }
}
