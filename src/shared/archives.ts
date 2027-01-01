import { getCuratedStation, Radio } from "@avoid.quest/sources/radio";

import type { MediaShape } from "./media";

export type ArchiveLink = {
  provider: "archives";
  shape: MediaShape | "page";
  url: string;
};

const stationOf = (host: string) => getCuratedStation(`https://${host}/`);
export const isStationSite = (host: string) => !!stationOf(host);
export const isArchiveHost = (host: string) =>
  isStationSite(host) && stationOf(host)?.brandId !== "alhara";

export function onStationSite(link: string, address: string) {
  try {
    const page = new URL(link).hostname;
    const host = new URL(address).hostname;
    const site = page.replace(/^www\./u, "");
    return isStationSite(page) && (host === site || host.endsWith(`.${site}`));
  } catch {
    return false;
  }
}

export function archiveLink(value: string): ArchiveLink | undefined {
  const link = Radio.parseUrl(value);
  if (
    !link ||
    link.shape === "station" ||
    !isArchiveHost(new URL(link.canonicalUrl).hostname)
  )
    return;
  const list = link.kind === "shows" ? "page" : "playlist";
  return {
    provider: "archives",
    shape: link.shape === "item" ? "atom" : list,
    url: link.canonicalUrl,
  };
}
