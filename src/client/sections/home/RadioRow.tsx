import { memo } from "react";
import { MediaArtwork } from "@/components/MediaArtwork";
import { MediaRow } from "@/components/MediaRow";
import { MediaTile } from "@/components/MediaTile";
import { PlayButton } from "@/components/PlayButton";
import { usePlayOn, waysOf } from "@/components/PlayOn";
import { Shelf, ShelfHeading } from "@/components/Shelf";
import { itemLocation } from "@/detail-navigation";
import { metaLine } from "@/media-caption";
import { useShell } from "@/sections/shell/shell-context";
import { avoidRadioPlaylistId, stationSources, type RadioStation } from "../../../shared/radio";
import { homeRowLabels, useKeptOrder } from "./home-rows";
import { DidntLoadShelf, shelfLength } from "./HomeSources";
import { besideLead, besideRow, Lead } from "./Lead";
import { useOnAir, useStationMenu } from "./on-air";
import { RowPlace } from "./RowPlace";

const title = homeRowLabels.radio;

/**
 * The stations on air, yours (saved, then played here lately) first; the heading opens every station. As Home's lead the first
 * stands large, with Play, so a Couch where nothing was left halfway opens on something to play.
 */
export const RadioRow = memo(function RadioRow({ lead }: { lead: boolean }) {
  const { recentRadio } = useShell();
  const { stations: all, show, meta, loading, favorites, builtIn } = useOnAir(true, recentRadio);
  const stations = useKeptOrder(all, (station) => station.id, !loading).slice(0, shelfLength);
  const first = stations[0];
  const error = favorites.error ?? builtIn.error;
  const line = (station: RadioStation) =>
    metaLine(
      meta(station) ||
        (station.sourceId === avoidRadioPlaylistId
          ? undefined
          : station.groupTitle || station.countryCode),
    );
  const retry = () => Promise.all([favorites.refetch(), builtIn.refetch()]);
  if (error && !first) return <DidntLoadShelf title={title} error={error} onRetry={retry} />;
  const shelf = (list: RadioStation[], titled: boolean) => (
    <Shelf
      title={title}
      label="Radio stations"
      heading={titled}
      href={titled ? "/radio" : undefined}
    >
      {list.map((station, index) => (
        <li key={station.id} className="flex shrink-0">
          <StationTile
            station={station}
            line={line(station)}
            show={show(station.id)}
            pageFirst={titled && index === 0}
          />
        </li>
      ))}
    </Shelf>
  );
  const beside = stations.slice(1, 1 + besideLead(stations.length));
  const below = stations.slice(1 + beside.length);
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
        <div className="grid min-w-0 gap-6">
          <div className="grid gap-2">
            <ShelfHeading title={title} href="/radio" />
            <StationLead
              station={first}
              line={line(first)}
              show={show(first.id)}
              beside={beside.map((station) => (
                <StationListRow
                  key={station.id}
                  station={station}
                  line={line(station)}
                  show={show(station.id)}
                />
              ))}
            />
          </div>
          {!!beside.length && <div className="md:hidden">{shelf(stations.slice(1), false)}</div>}
          {!!below.length && <div className="max-md:hidden">{shelf(below, false)}</div>}
        </div>
      ) : (
        shelf(stations, true)
      )}
    </RowPlace>
  );
});

type Station = {
  station: RadioStation;
  line: string;
  show: ReturnType<ReturnType<typeof useOnAir>["show"]>;
};

// A logo keeps its margins; a show's picture fills its place.
const isLogo = ({ station, show }: Pick<Station, "station" | "show">) =>
  !show?.artworkUrl || show.artworkUrl === station.logoUrl;

function StationLead({ station, line, show, beside }: Station & { beside: React.ReactNode }) {
  const { available, enqueueRadio } = useShell();
  const actions = useStationMenu()(station);
  return (
    <Lead
      label={title}
      title={station.name}
      meta={line}
      thumbnail={show?.artworkUrl ?? station.logoUrl}
      images={show?.images}
      shape="square"
      source={stationSources(station)}
      href={itemLocation("radio", station.id)}
      menu={actions}
      beside={beside}
    >
      <PlayButton
        pageFirst
        title={station.name}
        label="Play"
        disabled={!available}
        onPlay={() => void enqueueRadio(station, true)}
        actions={waysOf(actions)}
      />
    </Lead>
  );
}

function StationListRow({ station, line, show }: Station) {
  const { available, enqueueRadio } = useShell();
  const menu = useStationMenu();
  return (
    <MediaRow
      compact
      className={besideRow}
      artFit={isLogo({ station, show }) ? "contain" : "cover"}
      art={
        <MediaArtwork
          thumbnail={show?.artworkUrl ?? station.logoUrl}
          images={show?.images}
          title={station.name}
        />
      }
      title={station.name}
      meta={line}
      source={stationSources(station)}
      primary={{
        label: "Play",
        disabled: !available,
        onClick: () => void enqueueRadio(station, true),
      }}
      menu={menu(station)}
    />
  );
}

/** Every picture stands at the shelf's height in its own shape, a logo on its square ground, so a row reads as one shelf. */
function StationTile({ station, line, show, pageFirst }: Station & { pageFirst: boolean }) {
  const { available, enqueueRadio } = useShell();
  const { on } = usePlayOn();
  const menu = useStationMenu();
  const logo = isLogo({ station, show });
  return (
    <MediaTile
      className="home-radio-tile"
      fit="contain"
      natural={!logo}
      logo={logo}
      data-page-first={pageFirst || undefined}
      shape="square"
      title={station.name}
      meta={line}
      thumbnail={show?.artworkUrl ?? station.logoUrl}
      images={show?.images}
      source={stationSources(station)}
      aria-label={on(`Play ${station.name}`)}
      disabled={!available}
      onClick={() => void enqueueRadio(station, true)}
      menu={menu(station)}
    />
  );
}
