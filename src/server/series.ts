import type { QueueEntry } from "../shared/protocol";
import { providerMediaPage } from "../shared/providers";
import { isEpisodePage, seriesOf } from "../shared/series";

const pageOf = ({ source }: QueueEntry) => source.replace(/^web:/u, "");
export const isEpisode = (entry: QueueEntry) => isEpisodePage(pageOf(entry));
export const seriesOfEntry = (entry: QueueEntry) =>
  seriesOf(pageOf(entry), entry.collection);

export const publicPage = (entry: QueueEntry) =>
  entry.source.startsWith("web:") && !entry.endless && entry.kind !== "radio"
    ? providerMediaPage(pageOf(entry))
    : undefined;
