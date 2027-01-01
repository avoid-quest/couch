import type { QueueEntry } from "../shared/protocol";
import { providerMediaPage } from "../shared/providers";
import { isEpisodePage, seriesOf } from "../shared/series";

const pageOf = ({ source }: QueueEntry) => source.replace(/^web:/, "");
export const isEpisode = (entry: QueueEntry) => isEpisodePage(pageOf(entry));
export const seriesOfEntry = (entry: QueueEntry) => seriesOf(pageOf(entry), entry.collection);

/** Its page on a provider, which a client may see: never a radio station's, a stream's or a direct link. */
export const publicPage = (entry: QueueEntry) =>
  entry.source.startsWith("web:") && !entry.endless && entry.kind !== "radio"
    ? providerMediaPage(pageOf(entry))
    : undefined;
