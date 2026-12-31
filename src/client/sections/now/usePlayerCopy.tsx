import { useQuery } from "@tanstack/react-query";
import { radioFavoritesListQuery, radioProgrammesQuery, radioStationQuery } from "@/api/radio";
import { collectionLinks } from "@/collection-target";
import { ContentBreadcrumb } from "@/components/ContentBreadcrumb";
import { ContentLink } from "@/components/ContentLink";
import { MediaContext, mediaSubtitle } from "@/components/MediaContext";
import { RowOptions } from "@/components/RowMenu";
import { SearchNames } from "@/components/SearchNames";
import { queueItemLocation } from "@/detail-navigation";
import { searchLocation } from "@/search";
import { useHomeVerb } from "@/sections/home/home-rows";
import { sourceLabel } from "@/source-label";
import { linkTarget } from "../../../shared/providers";
import { radioShowNames } from "../../../shared/radio";
import { usePlaying } from "./usePlaying";

/** What the player says of what plays: its linked title, its trail, its byline and where it comes from. */
export function usePlayerCopy() {
  const { credentials, connected, current, show, title, station, radio, artworkStage } =
    usePlaying();
  const homeVerb = useHomeVerb();
  const radioGuides = useQuery({
    ...radioProgrammesQuery(credentials),
    enabled: connected && radio,
    refetchInterval: 60_000,
  });
  const radioFavorites = useQuery({
    ...radioFavoritesListQuery(credentials),
    enabled: connected && radio && !current?.source.startsWith("radio:"),
  });
  const stationId = current?.source.startsWith("radio:")
    ? current.source.slice(6)
    : (radioFavorites.data?.favorites.find((station) => station.url === current?.source)?.id ?? "");
  const stationDetails = useQuery({
    ...radioStationQuery(credentials, stationId),
    enabled: connected && !!stationId,
  });
  const detailHref = current && !current.liveSourceId ? queueItemLocation(current) : undefined;
  const source = current ? sourceLabel(current.source) : "";
  // As in Home's hero: a show's genre and host (its station is the link above), else the subtitle (series, episode or
  // channel), else the source (a station's is its stream host). A subtitle the relationship links already name isn't
  // said twice.
  // A station's tags follow its link under the show, or stand in for the byline while the station is the title.
  // A show's names search everything for them.
  const stationTags = radio ? (stationDetails.data?.tags ?? []) : [];
  const showNames = radioShowNames(show);
  const byline = !current
    ? ""
    : show
      ? showNames.length > 0 && <SearchNames names={showNames} />
      : stationTags.length
        ? stationTags.join(", ")
        : current.subtitle && !mediaSubtitle(current)
          ? ""
          : current.subtitle || (radio ? "Radio" : source);
  // Where it comes from can go on Home: its show, series or list, else its channel.
  const page =
    collectionLinks(current?.collection)[0] ??
    (linkTarget(current?.creator?.url ?? "") ? current?.creator : undefined);
  // A station's link names it under its show; without a show the title is the station, and already opens it. The
  // collections holding what plays are its trail over a picture, above the title as on a Stage, and beside artwork part
  // of this line.
  const context = current && (
    <span className="flex min-w-0 items-center gap-1">
      {/* A channel has no page to link to, so under its show stands its name. */}
      {show && !radio && <span className="text-base text-muted-foreground">{current.title}</span>}
      <MediaContext
        creator={current.creator}
        collection={artworkStage ? current.collection : undefined}
        radio={station}
      />
      {page && <RowOptions title={page.title} actions={homeVerb(page)} />}
    </span>
  );
  const trail = current && (
    <ContentBreadcrumb
      player
      collection={current.collection}
      className="[&_[data-slot=breadcrumb-list]]:text-base"
    />
  );
  // A show has no page of its own, so its title searches for it.
  const titleHref = show?.title ? searchLocation({ query: show.title, source: "All" }) : detailHref;
  const linkedTitle = titleHref ? (
    <ContentLink href={titleHref} className="no-underline hover:underline">
      {title}
    </ContentLink>
  ) : (
    title
  );
  return {
    detailHref,
    byline,
    context,
    trail,
    linkedTitle,
    stationTags,
    guide: stationId ? radioGuides.data?.[stationId] : undefined,
  };
}
