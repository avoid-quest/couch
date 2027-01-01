import { canIdentify } from "../shared/identified-song";
import type { QueueEntry } from "../shared/protocol";
import {
  mediaIdentity,
  musicProviders,
  providerForUrl,
  providerMediaPage,
} from "../shared/providers";
import type { Database } from "./sqlite";

const pageOf = (source: string) => source.replace(/^web:/u, "");
const isFilm = (entry: QueueEntry) => {
  const provider = providerForUrl(pageOf(entry.source));
  return !!provider && !musicProviders.has(provider) && canIdentify(entry);
};
const identityOf = (source: string) => {
  const page = pageOf(source);
  return mediaIdentity(providerMediaPage(page) ?? page) ?? source;
};

export function markWatched(db: Database, entry: QueueEntry) {
  if (!isFilm(entry)) return false;
  const identity = identityOf(entry.source);
  const seen = db
    .query<{ id: string; source: string }, []>(
      "SELECT id, source FROM for_later WHERE watched = 0"
    )
    .all()
    .filter((row) => identityOf(row.source) === identity);
  for (const { id } of seen)
    db.query("UPDATE for_later SET watched = 1 WHERE id = ?").run(id);
  return seen.length > 0;
}
