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

type Playing = ReturnType<typeof usePlaying>;

function useStation({ credentials, connected, current, radio }: Playing) {
  const isReading = connected && radio;
  const own = current?.source.startsWith("radio:")
    ? current.source.slice(6)
    : undefined;
  const guides = useQuery({
    ...radioProgrammesQuery(credentials),
    enabled: isReading,
    refetchInterval: 60_000,
  });
  const favorites = useQuery({
    ...radioFavoritesListQuery(credentials),
    enabled: isReading && own === undefined,
  });
  const saved = favorites.data?.favorites.find(
    (favorite) => favorite.url === current?.source
  );
  const id = own ?? saved?.id ?? "";
  const details = useQuery({
    ...radioStationQuery(credentials, id),
    enabled: connected && !!id,
  });
  const info = radio ? details.data : undefined;
  return {
    info,
    tags: info?.tags ?? [],
    guide: id ? guides.data?.[id] : undefined,
  };
}

function bylineOf({ current, show, radio }: Playing, tags: string[]) {
  if (!current) return "";
  if (show) {
    const names = radioShowNames(show);
    return names.length > 0 && <SearchNames names={names} />;
  }
  if (tags.length) return tags.join(", ");
  if (current.subtitle && !mediaSubtitle(current)) return "";
  const source = radio ? "Radio" : sourceLabel(current.source);
  return metaLine(current.subtitle) || source;
}

function Context({
  playing: { current, show, radio, episode, artworkStage, station },
}: {
  playing: Playing;
}) {
  const plain = "text-muted-foreground text-base";
  return (
    <span className="flex min-w-0 items-center gap-1">
      {show && !radio && <span className={plain}>{current?.title}</span>}
      {episode ? (
        <span className={plain}>{episode}</span>
      ) : (
        <MediaContext
          creator={current?.creator}
          collection={artworkStage ? current?.collection : undefined}
          radio={station}
        />
      )}
    </span>
  );
}

export function usePlayerCopy() {
  const playing = usePlaying();
  const { current, show, title } = playing;
  const { info, tags, guide } = useStation(playing);
  const archive = useShowArchive(show);
  const detailHref =
    current && !current.liveSourceId ? queueItemLocation(current) : undefined;
  const titleHref = archive?.href ?? detailHref;
  const creator = current?.creator;
  return {
    archive,
    detailHref,
    page:
      collectionLinks(current?.collection)[0] ??
      (linkTarget(creator?.url ?? "") ? creator : undefined),
    stationInfo: info,
    byline: bylineOf(playing, tags),
    context: current && <Context playing={playing} />,
    linkedTitle: titleHref ? (
      <ContentLink href={titleHref} className="no-underline hover:underline">
        {title}
      </ContentLink>
    ) : (
      title
    ),
    stationTags: tags,
    guide,
  };
}
