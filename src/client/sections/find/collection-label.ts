import type { ProviderItem } from "../../../shared/providers";
import type { SearchHit } from "./SearchOnlineResults";

export function collectionLabel(item: ProviderItem): SearchHit["collection"] {
  if (item.kind === "media") return;
  if (item.kind === "channel") return "Channel";
  if (item.provider === "bandcamp") return "Album";
  if (item.provider === "raiplay") return "Programme";
  const path = new URL(item.url).pathname;
  if (item.provider === "movies123" && /^\/season\/[\w-]+-\d+\/?$/u.test(path))
    return "Season";
  if (item.provider === "streamingcommunity")
    return /\/season-\d+$/u.test(path) ? "Season" : "Series";
  if (item.provider === "animesaturn" || item.provider === "animeunity")
    return "Series";
  return "List";
}
