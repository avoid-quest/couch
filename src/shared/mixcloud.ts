import { isMixcloudPageUrl, Mixcloud } from "@avoid.quest/sources/mixcloud";
import type { MediaShape } from "./media";

/**
 * A Mixcloud page: a mix (atom), a user's uploads, favorites or listens or one playlist (playlist), or a user's
 * playlists (a page to open).
 */
export type MixcloudLink = {
  provider: "mixcloud";
  shape: MediaShape | "page";
  kind?: string;
  /** The canonical page, `https://www.mixcloud.com/<user>/…/` as Mixcloud's API spells it. */
  url: string;
};

export const isMixcloudHost = (host: string) => isMixcloudPageUrl(`https://${host}/`);

/** What a Mixcloud link is, from the link alone. */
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
