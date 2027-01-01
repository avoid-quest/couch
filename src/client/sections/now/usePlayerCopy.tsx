import { useQuery } from "@tanstack/react-query";

import {
  radioFavoritesListQuery,
  radioProgrammesQuery,
  radioStationQuery,
} from "@/api/radio";
import { collectionLinks } from "@/collection-target";
import { ContentLink } from "@/components/ContentLink";
import { MediaContext, mediaSubtitle } from "@/components/MediaContext";
import { SearchNames } from "@/components/SearchNames";
import { queueItemLocation } from "@/detail-navigation";
import { metaLine } from "@/media-caption";
import { useShowArchive } from "@/show-archive";
import { sourceLabel } from "@/source-label";

import { linkTarget } from "../../../shared/providers";
import { radioShowNames } from "../../../shared/radio";
import { usePlaying } from "./usePlaying";

export function usePlayerCopy() {
  const {
    credentials,
    connected,
    current,
    show,
    title,
    episode,
    station,
    radio,
    artworkStage,
  } = usePlaying();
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
    : (radioFavorites.data?.favorites.find(
        (favorite) => favorite.url === current?.source
      )?.id ?? "");
  const stationDetails = useQuery({
    ...radioStationQuery(credentials, stationId),
    enabled: connected && !!stationId,
  });
  const detailHref =
    current && !current.liveSourceId ? queueItemLocation(current) : undefined;
  const source = current ? sourceLabel(current.source) : "";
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
          : metaLine(current.subtitle) || (radio ? "Radio" : source);
  const page =
    collectionLinks(current?.collection)[0] ??
    (linkTarget(current?.creator?.url ?? "") ? current?.creator : undefined);
  const context = current && (
    <span className="flex min-w-0 items-center gap-1">
      {show && !radio && (
        <span className="text-muted-foreground text-base">{current.title}</span>
      )}
      {episode ? (
        <span className="text-muted-foreground text-base">{episode}</span>
      ) : (
        <MediaContext
          creator={current.creator}
          collection={artworkStage ? current.collection : undefined}
          radio={station}
        />
      )}
    </span>
  );
  const archive = useShowArchive(show);
  const titleHref = archive?.href ?? detailHref;
  const linkedTitle = titleHref ? (
    <ContentLink href={titleHref} className="no-underline hover:underline">
      {title}
    </ContentLink>
  ) : (
    title
  );
  return {
    archive,
    detailHref,
    page,
    stationInfo: radio ? stationDetails.data : undefined,
    byline,
    context,
    linkedTitle,
    stationTags,
    guide: stationId ? radioGuides.data?.[stationId] : undefined,
  };
}
