import { isMixcloudPageUrl, Mixcloud } from "@avoid.quest/sources/mixcloud";

import type { MediaShape } from "./media";

export type MixcloudLink = {
  provider: "mixcloud";
  shape: MediaShape | "page";
  kind?: string;
  url: string;
};

export const isMixcloudHost = (host: string) =>
  isMixcloudPageUrl(`https://${host}/`);

export function mixcloudLink(value: string): MixcloudLink | undefined {
  const link = Mixcloud.parseUrl(value);
  if (!link) return;
  const list = link.kind === "playlists" ? "page" : "playlist";
  return {
    provider: "mixcloud",
    shape: link.shape === "item" ? "atom" : list,
    kind: link.kind,
    url: link.canonicalUrl,
  };
}
