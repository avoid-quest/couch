import { memo } from "react";
import { MediaTile } from "@/components/MediaTile";
import { usePlayOn } from "@/components/PlayOn";
import { Shelf } from "@/components/Shelf";
import { itemLocation } from "@/detail-navigation";
import { metaLine } from "@/media-caption";
import { useShell } from "@/sections/shell/shell-context";
import { avoidRadioPlaylistId, stationSources } from "../../../shared/radio";
import { homeRowLabels, useKeptOrder } from "./home-rows";
import { DidntLoadShelf, shelfLength } from "./HomeSources";
import { Lead, type Leading } from "./Lead";
import { useOnAir, useStationMenu } from "./on-air";
import { RowPlace } from "./RowPlace";

const title = homeRowLabels.radio;

/**
 * The stations on air, yours (saved, then played here lately) first; the heading opens every station. It leads Home where
 * nothing was left halfway, so that there is something to play.
 */
export const RadioRow = memo(function RadioRow({ lead }: { lead: boolean }) {
  const { recentRadio, available, enqueueRadio } = useShell();
  const { stations: all, show, meta, loading, favorites, builtIn } = useOnAir(true, recentRadio);
  const { on } = usePlayOn();
  const menu = useStationMenu();
  const stations = useKeptOrder(all, (station) => station.id, !loading).slice(0, shelfLength);
  const error = favorites.error ?? builtIn.error;
  const retry = () => Promise.all([favorites.refetch(), builtIn.refetch()]);
  if (error && !stations.length)
    return <DidntLoadShelf title={title} error={error} onRetry={retry} />;
  const leading = stations.map((station, index): Leading => {
    const now = show(station.id);
    const line = metaLine(
      meta(station) ||
        (station.sourceId === avoidRadioPlaylistId
          ? undefined
          : station.groupTitle || station.countryCode),
    );
    const picture = {
      thumbnail: now?.artworkUrl ?? station.logoUrl,
      images: now?.images,
      // A logo keeps its margins; a show's picture fills its place.
      logo: !now?.artworkUrl || now.artworkUrl === station.logoUrl,
      shape: "square",
    } as const;
    const play = () => void enqueueRadio(station, true);
    return {
      id: station.id,
      title: station.name,
      line,
      ...picture,
      href: itemLocation("radio", station.id),
      play: { label: "Play", run: play, disabled: !available },
      menu: menu(station),
      tile: (
        <MediaTile
          key={station.id}
          {...picture}
          data-page-first={(!lead && index === 0) || undefined}
          title={station.name}
          meta={line}
          source={stationSources(station)}
          aria-label={on(`Play ${station.name}`)}
          disabled={!available}
          onClick={play}
          menu={menu(station)}
        />
      ),
    };
  });
  const [first, ...others] = leading;
  return (
    <RowPlace
      id="radio"
      title={title}
      lead={lead}
      // Not before the saved ones are there: they lead.
      loading={favorites.isPending || (loading && !first)}
      error={error}
      onRetry={retry}
    >
      {!first ? null : lead ? (
        <Lead label={title} heading={title} href="/radio" items={[first, ...others]} />
      ) : (
        <Shelf title={title} label="Radio stations" href="/radio">
          {leading.map((item) => item.tile)}
        </Shelf>
      )}
    </RowPlace>
  );
});
