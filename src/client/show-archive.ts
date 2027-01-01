import { useQuery } from "@tanstack/react-query";
import { providerPageQuery } from "@/api/providers";
import { collectionLocation } from "@/detail-navigation";
import { useShell } from "@/sections/shell/shell-context";
import { useSessionGate } from "@/session/session-context";
import { providerForUrl, type ProviderItem } from "../shared/providers";

// A station's drawer for everybody who comes once: there the episode itself says more.
const everybody = /^(?:guests?|guest mix(?:es)?|specials?)$/i;

/** Where an episode's or a show's own page in the archive leads: the show with all its episodes, else the episode. */
export function archiveOf(item: Pick<ProviderItem, "kind" | "title" | "url" | "collection">) {
  const show = item.kind === "media" ? item.collection : { title: item.title, url: item.url };
  const collection = show && !everybody.test(show.title) ? show : undefined;
  return {
    collection,
    href: collectionLocation({ provider: "archives", url: collection?.url ?? item.url }),
  };
}

/**
 * The show on air in its station's own archive, where the station says which one it is, never a search for its name. What
 * it says of itself fills in what the station's guide leaves out.
 */
export function useShowArchive(show: { programmeUrl?: string } | null | undefined) {
  const { credentials } = useShell();
  const { connected } = useSessionGate();
  const url =
    show?.programmeUrl && providerForUrl(show.programmeUrl) === "archives"
      ? show.programmeUrl
      : undefined;
  const page = useQuery({
    ...providerPageQuery(credentials, "archives", { url: url ?? "" }),
    enabled: connected && !!url,
    retry: false,
    staleTime: 60 * 60_000,
  });
  const item = page.data?.item;
  return item && { ...archiveOf(item), description: item.description };
}
