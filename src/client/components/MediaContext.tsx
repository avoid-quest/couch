import { radioBrowseLocation, radioBrowseSources } from "@/radio-navigation";
import { searchLocation } from "@/search-route";
import { providerNames } from "../../shared/providers";
import type { ProviderId } from "../../shared/providers";
import { collectionLinks } from "@/collection-target";
import { collectionLocation, itemLocation, useDetailNavigation } from "@/detail-navigation";
import type { MenuAction } from "./RowMenu";
import { ContentLink } from "./ContentLink";
import type { CollectionLink, MediaCollection } from "../../shared/media";
import { providerForUrl, raiPlaySeason } from "../../shared/providers";
import { cn } from "@/lib/utils";

export type Related = {
  source?: string;
  collection?: MediaCollection;
  creator?: CollectionLink;
  radio?: { id: string; title: string };
};

/** An item's named relationships (its source, creator, series and season, station) as destinations. */
export function relatedLinks({ collection, creator, radio, source }: Related) {
  const creatorProvider = creator && providerForUrl(creator.url);
  const provider = (Object.keys(providerNames) as ProviderId[]).find(
    (id) => providerNames[id] === source,
  );
  const radioSource = radioBrowseSources.find((value) => value === source);
  const sourceHref = provider
    ? collectionLocation({ provider, url: "" })
    : radioSource || source === "Radio"
      ? radioBrowseLocation(radioSource)
      : source === "Live TV"
        ? "/live-tv"
        : undefined;
  const links = [
    ...(source && sourceHref ? [{ title: source, href: sourceHref }] : []),
    ...(creator && creatorProvider
      ? [
          {
            title: creator.title,
            href: ["bandcamp", "soundcloud"].includes(creatorProvider)
              ? searchLocation({ query: creator.title, source: providerNames[creatorProvider] })
              : collectionLocation({ provider: creatorProvider, url: creator.url }),
          },
        ]
      : []),
    // A RaiPlay programme files its episodes in a set called "Puntate", whose name says nothing beside the programme's;
    // a named set ("Blob 9", "Blob 9 - Clip") stays.
    ...collectionLinks(collection)
      .filter(
        (item, _, all) =>
          !(
            all.length > 1 &&
            /ContentSet-[a-f0-9-]+/i.test(item.url) &&
            /^puntate$/i.test(item.title.trim())
          ),
      )
      .map((item) => ({
        title: item.title,
        href: collectionLocation(item),
      })),
    ...(radio ? [{ title: radio.title, href: itemLocation("radio", radio.id) }] : []),
  ]
    .filter((link, index, all) => all.findIndex((other) => other.href === link.href) === index)
    // A profile's own page comes after a search for its name, and says the same.
    .filter((link, index, all) => all.findLastIndex((o) => o.title === link.title) === index);
  return { links, sourceHref };
}

/**
 * A tile's or a row's relationships, as the last verbs in its menu ("Go to Phony"): a shelf or a list is pictures and
 * titles, and the item's own page and its menu hold where it leads.
 */
export function useRelatedMenu(related: Related | undefined): MenuAction[] {
  const navigation = useDetailNavigation();
  if (!related) return [];
  return relatedLinks(related).links.map((link) => ({
    label: `Go to ${link.title}`,
    run: () => navigation.open(link.href),
  }));
}

/** Named relationships as visible links, where an item has the room (a Stage, the player, the now-playing bar). */
export function MediaContext({ className, ...related }: Related & { className?: string }) {
  const { source } = related;
  const { links, sourceHref } = relatedLinks(related);
  if (!links.length && !source) return null;
  return (
    <span
      data-media-context
      className={cn(
        "flex min-w-0 flex-wrap items-center gap-x-3 text-sm text-muted-foreground",
        className,
      )}
    >
      {source && !sourceHref && <span>{source}</span>}
      {links.map((link) => (
        <ContentLink
          key={link.href}
          href={link.href}
          className="inline-flex min-h-8 max-w-full items-center break-words touch:min-h-11"
        >
          {link.title}
        </ContentLink>
      ))}
    </span>
  );
}

// Providers space and case one name differently ("DISCOS REDONDOS  ( FULL ALBUMS )" as the link, with one space as the byline).
const sameName = (value?: string) => value?.replace(/\s+/g, " ").trim().toLocaleLowerCase();
/** A linked creator or collection already supplies this byline. Keep other subtitle information. */
export function mediaSubtitle({
  subtitle,
  creator,
  collection,
  url,
  source,
}: {
  subtitle?: string;
  creator?: CollectionLink;
  collection?: MediaCollection;
  url?: string;
  source?: string;
}) {
  const linked = [
    creator && providerForUrl(creator.url) ? creator.title : undefined,
    ...collectionLinks(collection).map((item) => item.title),
  ].map(sameName);
  // RaiPlay names an episode's programme after its season; its items saved before Couch dropped that label still
  // carry it.
  const raiPlay = [url, source?.replace(/^web:/, ""), collection?.url, creator?.url].some(
    (link) => !!link && providerForUrl(link) === "raiplay",
  );
  const byline = raiPlay ? subtitle?.replace(raiPlaySeason, "") : subtitle;
  return byline && linked.includes(sameName(byline)) ? undefined : byline;
}
