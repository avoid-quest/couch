// The last queries typed into the header's field, per Couch, so a TV's remote can reach one without typing it again.
const key = (installationId: string) => `couch.search-recents:${installationId}`;
export const readSearchRecents = (installationId: string): string[] => {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(key(installationId)) ?? "[]");
    return Array.isArray(stored)
      ? stored.filter((entry): entry is string => typeof entry === "string").slice(0, 8)
      : [];
  } catch {
    return [];
  }
};
export function rememberSearch(installationId: string, query: string) {
  const next = [
    query,
    ...readSearchRecents(installationId).filter(
      (entry) => entry.toLocaleLowerCase() !== query.toLocaleLowerCase(),
    ),
  ].slice(0, 8);
  return write(installationId, next);
}
/** Forgets one search, or all of them. */
export const forgetSearch = (installationId: string, query?: string) =>
  write(
    installationId,
    query === undefined ? [] : readSearchRecents(installationId).filter((entry) => entry !== query),
  );
function write(installationId: string, recents: string[]) {
  try {
    localStorage.setItem(key(installationId), JSON.stringify(recents));
  } catch {
    /* Recents are best-effort. */
  }
  return recents;
}
