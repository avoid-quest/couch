import { canIdentify } from "../shared/identified-song";
import {
  mediaIdentity,
  musicProviders,
  providerForUrl,
  providerMediaPage,
} from "../shared/providers";
import type { QueueEntry } from "../shared/protocol";
import type { Database } from "./sqlite";

const pageOf = (source: string) => source.replace(/^web:/, "");
/** Music and links are saved to have them again, so only a film or video of a source Couch knows is ever done with. */
const isFilm = (entry: QueueEntry) => {
  const provider = providerForUrl(pageOf(entry.source));
  return !!provider && !musicProviders.has(provider) && canIdentify(entry);
};
const identityOf = (source: string) => {
  const page = pageOf(source);
  return mediaIdentity(providerMediaPage(page) ?? page) ?? source;
};

/** Something was seen to the end: whether it was a film or video that waited in Saved. */
export function markWatched(db: Database, entry: QueueEntry) {
  if (!isFilm(entry)) return false;
  const identity = identityOf(entry.source);
  const seen = db
    .query<{ id: string; source: string }, []>("SELECT id, source FROM for_later WHERE watched = 0")
    .all()
    .filter((row) => identityOf(row.source) === identity);
  for (const { id } of seen) db.query("UPDATE for_later SET watched = 1 WHERE id = ?").run(id);
  return seen.length > 0;
}
