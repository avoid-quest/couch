import { radioBrowseLocation, radioBrowseSources } from "@/radio-navigation";
import { searchLocation } from "@/search";
import { providerNames } from "../../shared/providers";
import type { ProviderId } from "../../shared/providers";
import { collectionLinks } from "@/collection-target";
import { collectionLocation, itemLocation, useDetailNavigation } from "@/detail-navigation";
import type { MenuAction } from "./RowMenu";
import { ContentLink } from "./ContentLink";
import type { CollectionLink, MediaCollection } from "../../shared/media";
import { providerForUrl } from "../../shared/providers";
import { cn } from "@/lib/utils";

export type Related = {
  source?: string;
  collection?: MediaCollection;
  creator?: CollectionLink;
  radio?: { id: string; title: string };
};

/** An item's named relationships (its source, creator, series and season, station) as destinations. */
function relatedLinks({ collection, creator, radio, source }: Related) {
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
    ...collectionLinks(collection)
      .filter((item, _, all) => !(all.length > 1 && episodeSet(item.url)))
      .map((item) => ({
        title: item.title,
        href: collectionLocation(item),
      })),
    ...(radio ? [{ title: radio.title, href: itemLocation("radio", radio.id) }] : []),
  ].filter((link, index, all) => all.findIndex((other) => other.href === link.href) === index);
  return { links, sourceHref };
}

// A RaiPlay programme files its episodes in sets ("Puntate"), whose name says nothing beside the programme's.
export const episodeSet = (url: string) => /ContentSet-[a-f0-9-]+/i.test(url);

/**
 * A tile's or a row's relationships, the Go verbs in its menu ("Go to Phony"): at most two, nearest first (its season
 * or series, then its channel or station), never its source, which its page and the Browse line already lead to.
 */
export function useRelatedMenu(related: Related | undefined): MenuAction[] {
  const navigation = useDetailNavigation();
  if (!related) return [];
  const { links } = relatedLinks({ ...related, source: undefined });
  const [creator] = related.creator && providerForUrl(related.creator.url) ? links : [];
  return [...links.filter((link) => link !== creator).reverse(), ...(creator ? [creator] : [])]
    .slice(0, 2)
    .map((link) => ({
      label: `Go to ${link.title}`,
      group: "go",
      run: () => navigation.open(link.href),
    }));
}

/** Named relationships as visible links, where an item has the room (a Stage, the player, the now-playing bar). */
export function MediaContext({ className, ...related }: Related & { className?: string }) {
  const { source } = related;
  const { links, sourceHref } = relatedLinks(related);
  if (!links.length && !source) return null;
  const parts = [
    ...(source && !sourceHref ? [<span key="source">{source}</span>] : []),
    ...links.map((link) => (
      <ContentLink
        key={link.href}
        href={link.href}
        className="inline-flex min-h-8 max-w-full items-center break-words touch:min-h-11"
      >
        {link.title}
      </ContentLink>
    )),
  ];
  // Its parts join with commas, each comma kept with the part before it: "YouTube, Blender".
  return (
    <span
      data-media-context
      className={cn(
        "flex min-w-0 flex-wrap items-center gap-x-[0.3em] text-sm text-muted-foreground",
        className,
      )}
    >
      {parts.map((part, index) =>
        index < parts.length - 1 ? (
          <span key={part.key} className="inline-flex max-w-full min-w-0 items-center">
            {part},
          </span>
        ) : (
          part
        ),
      )}
    </span>
  );
}

// Providers space and case one name differently ("DISCOS REDONDOS  ( FULL ALBUMS )" as the link, with one space as the byline).
const sameName = (value?: string) => value?.replace(/\s+/g, " ").trim().toLocaleLowerCase();
// RaiPlay named an episode's programme after its season ("St 2026/27 - Blob"), as items kept from it still do.
const raiPlaySeason = /^St\s+\d{4}\/\d{2}\s+-\s+/;
/** A linked creator or collection already supplies this byline. Keep other subtitle information. */
export function mediaSubtitle({
  subtitle,
  creator,
  collection,
}: {
  subtitle?: string;
  creator?: CollectionLink;
  collection?: MediaCollection;
}) {
  const linked = [
    creator && providerForUrl(creator.url) ? creator.title : undefined,
    ...collectionLinks(collection).map((item) => item.title),
  ].map(sameName);
  const byline = subtitle?.replace(raiPlaySeason, "");
  return byline && linked.includes(sameName(byline)) ? undefined : byline;
}
