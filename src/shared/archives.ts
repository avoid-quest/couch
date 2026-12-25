import { getCuratedStation, Radio } from "@avoid.quest/sources/radio";
import type { MediaShape } from "./media";

/**
 * A station's archive page: one recorded episode (atom), a show, resident, series or style (playlist), or all the
 * station's shows, to choose from (page).
 */
export type ArchiveLink = {
  provider: "archives";
  shape: MediaShape | "page";
  /** The station's own page, the one Couch saves and shows. */
  url: string;
};

const stationOf = (host: string) => getCuratedStation(`https://${host}/`);
/** Whether a host is one of the stations' own sites, whose pages besides episodes and shows play the station live. */
export const isStationSite = (host: string) => !!stationOf(host);
/** Whether a station's own site holds its archive: Radio Alhara's is on Mixcloud, and opens as Mixcloud. */
export const isArchiveHost = (host: string) =>
  isStationSite(host) && stationOf(host)?.brandId !== "alhara";

/** Whether `address` is on the same station's site as the page `link`: its host, or under it (icecast.lyl.live). */
export function onStationSite(link: string, address: string) {
  try {
    const page = new URL(link).hostname;
    const host = new URL(address).hostname;
    const site = page.replace(/^www\./, "");
    return isStationSite(page) && (host === site || host.endsWith(`.${site}`));
  } catch {
    return false;
  }
}

/** What a station's link is, from the link alone: Couch can tell before fetching anything. */
export function archiveLink(value: string): ArchiveLink | undefined {
  const link = Radio.parseUrl(value);
  if (!link || link.shape === "station" || !isArchiveHost(new URL(link.canonicalUrl).hostname))
    return;
  const list = link.kind === "shows" ? "page" : "playlist";
  return {
    provider: "archives",
    shape: link.shape === "item" ? "atom" : list,
    url: link.canonicalUrl,
  };
}
