import {
  Button,
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
} from "@avoid.quest/ui";
import { useDebouncedValue } from "@tanstack/react-pacer";
import { useLocation, useNavigate } from "@tanstack/react-router";
import { useState } from "react";

import { collectionPagination } from "@/collection-pagination";
import { BrowsePagination } from "@/components/BrowsePagination";
import { ContentBreadcrumb } from "@/components/ContentBreadcrumb";
import { Strip, FilterChoice } from "@/components/ContentFilters";
import { FilterSelect } from "@/components/FilterSelect";
import { MediaRowsSkeleton } from "@/components/LoadingMedia";
import { NoPlaylists } from "@/components/NoPlaylists";
import { PageHeader } from "@/components/PageHeader";
import { radioTime } from "@/components/RadioSchedule";
import { Wall } from "@/components/Shelf";
import { metaLine } from "@/media-caption";
import { SearchHere } from "@/page-field";
import { radioBrowseLocation, radioBrowseSources } from "@/radio-navigation";
import { HitTile, SourceProblems } from "@/sections/find/Hits";
import type { SearchResultSummary } from "@/sections/find/SearchOnlineResults";
import { useRadioList } from "@/sections/find/SearchRadioResults";
import { useShell } from "@/sections/shell/shell-context";
import { useSessionGate } from "@/session/session-context";

import { radioLabels } from "../../../shared/radio";

const sourceLabels = {
  "avoid radio": "Built-in",
  "Radio playlists": "Playlists",
  "Radio directory": "Directory",
} as const satisfies Record<(typeof radioBrowseSources)[number], string>;

const labelsOf = (hit: NonNullable<SearchResultSummary["hits"]>[number]) =>
  radioLabels([...(hit.radio?.tags ?? []), ...(hit.radio?.categories ?? [])]);

type RadioSource = (typeof radioBrowseSources)[number];

const readRadioSearch = (
  search: Record<string, unknown>,
  searchStr: string
) => {
  const params = new URLSearchParams(searchStr);
  const source =
    radioBrowseSources.find((value) => value === params.get("radioSource")) ??
    "avoid radio";
  const filter =
    typeof search.filter === "string" ? search.filter.slice(0, 200) : "";
  const genre = params.get("genre") ?? "";
  const requestedPage =
    typeof search.page === "number" &&
    Number.isSafeInteger(search.page) &&
    search.page > 0
      ? search.page
      : 1;
  return { source, filter, genre, requestedPage };
};

const filterRadioHits = (
  hits: NonNullable<SearchResultSummary["hits"]>,
  source: RadioSource,
  genre: string,
  text: string
) =>
  hits
    .filter(
      (hit) =>
        (!genre ||
          labelsOf(hit).some(
            (label) => label.toLowerCase() === genre.toLowerCase()
          )) &&
        [
          hit.title,
          hit.meta,
          hit.radio?.host,
          hit.radio?.group,
          ...labelsOf(hit),
        ]
          .join(" ")
          .toLocaleLowerCase()
          .includes(text)
    )
    .map((hit) => ({
      ...hit,
      meta: metaLine(
        ...hit.meta.split(" · ").filter((part) => part !== source)
      ),
    }));

function RadioFilters({
  source,
  genre,
  genres,
  onSource,
  onGenre,
}: {
  source: RadioSource;
  genre: string;
  genres: string[];
  onSource: (next: RadioSource) => void;
  onGenre: (next: string) => void;
}) {
  return (
    <Strip
      label="Radio filters"
      actions={
        (genres.length > 0 || genre) && (
          <FilterSelect
            label="Genre"
            className="max-w-36 sm:max-w-64"
            value={genre || "__all"}
            onChange={(value) => onGenre(value === "__all" ? "" : value)}
            options={[
              { value: "__all", label: "All genres" },
              ...radioLabels([...genres, ...(genre ? [genre] : [])]).map(
                (value) => ({
                  value,
                  label: value,
                })
              ),
            ]}
          />
        )
      }
    >
      <FilterChoice
        label="Source"
        value={source}
        onChange={onSource}
        options={radioBrowseSources.map((value) => ({
          value,
          label: sourceLabels[value],
        }))}
      />
    </Strip>
  );
}

function RadioEmptyState({
  source,
  filter,
  genre,
  text,
  connected,
  onClear,
}: {
  source: RadioSource;
  filter: string;
  genre: string;
  text: string;
  connected: boolean;
  onClear: () => void;
}) {
  if (!filter && !genre && source === "Radio playlists")
    return (
      <NoPlaylists
        what="radio playlists"
        settings="/settings/couch/sources/radio"
      />
    );
  const message =
    source === "Radio directory" && text
      ? `None of the stations listed here match.${connected ? " Type three characters to search the whole directory." : ""}`
      : filter || genre
        ? "No stations match. Try another name or genre."
        : "No stations are available right now. Try another source.";
  return (
    <Empty>
      <EmptyHeader>
        <EmptyDescription>{message}</EmptyDescription>
      </EmptyHeader>
      {(filter || genre) && (
        <EmptyContent>
          <Button variant="ghost" onClick={onClear}>
            Clear filters
          </Button>
        </EmptyContent>
      )}
    </Empty>
  );
}

function useRadioBrowseState(
  source: RadioSource,
  filter: string,
  genre: string,
  connected: boolean
) {
  const typed = filter.trim().slice(0, 100);
  const wanted = source === "Radio directory" && typed.length >= 3 ? typed : "";
  const [settled] = useDebouncedValue(wanted, { wait: 500 });
  const asked = wanted && settled;
  const answer = useRadioList(source, asked);
  const isAnswered = !!answer.hits?.length || (connected && !answer.loading);
  const [shown, setShown] = useState({ source, asked, hits: answer.hits });
  if (
    isAnswered &&
    (shown.hits !== answer.hits ||
      shown.source !== source ||
      shown.asked !== asked)
  )
    setShown({ source, asked, hits: answer.hits });
  const summary =
    !isAnswered && shown.source === source
      ? { ...answer, hits: shown.hits }
      : answer;
  const loading = summary.loading || (connected && asked !== wanted);
  const text =
    wanted && shown.source === source && shown.asked === wanted
      ? ""
      : filter.trim().toLocaleLowerCase();
  const rawHits = summary.hits ?? [];
  const genres = radioLabels(rawHits.flatMap(labelsOf)).toSorted((a, b) =>
    a.localeCompare(b)
  );
  const hits = filterRadioHits(rawHits, source, genre, text);
  return { summary, loading, text, genres, hits };
}

function RadioStationWall({
  hits,
}: {
  hits: ReturnType<typeof filterRadioHits>;
}) {
  if (!hits.length) return null;
  return (
    <Wall label="Radio stations">
      {hits.map((hit, index) => (
        <HitTile
          key={hit.id}
          hit={hit}
          showSource={false}
          meta={hit.meta}
          after={
            hit.radio?.next &&
            `${radioTime(hit.radio.next.start)} ${hit.radio.next.title}`
          }
          pageFirst={index === 0}
        />
      ))}
    </Wall>
  );
}

const focusRadioStations = () => {
  const heading = document.getElementById("radio-stations");
  heading?.focus({ preventScroll: true });
  heading?.scrollIntoView({ block: "start" });
};

const radioPageFromHref = (href: string) =>
  Number(new URL(href, location.origin).searchParams.get("page") ?? 1);

const stationCountLabel = (loading: boolean, count: number) =>
  loading ? "" : `${count} ${count === 1 ? "station" : "stations"}`;

export function RadioPage() {
  const { focusSearch } = useShell();
  const { connected } = useSessionGate();
  const { search, searchStr } = useLocation();
  const navigate = useNavigate();
  const { source, filter, genre, requestedPage } = readRadioSearch(
    search,
    searchStr
  );
  const { summary, loading, text, genres, hits } = useRadioBrowseState(
    source,
    filter,
    genre,
    connected
  );
  const paging = collectionPagination(hits.length, requestedPage, []);
  const goToPage = (page: number) =>
    void navigate({
      href: radioBrowseLocation(source, page, filter, genre),
      resetScroll: false,
    }).then(focusRadioStations);
  return (
    <section data-page="Radio" className="space-y-item min-w-0">
      <PageHeader breadcrumb={<ContentBreadcrumb />} title="Radio" />
      <SearchHere
        label="Radio"
        value={filter}
        onChange={(next) =>
          void navigate({
            href: radioBrowseLocation(source, 1, next, genre),
            replace: true,
            resetScroll: false,
          })
        }
      />
      <RadioFilters
        source={source}
        genre={genre}
        genres={genres}
        onSource={(next) =>
          void navigate({
            href: radioBrowseLocation(next, 1, filter, genre),
            resetScroll: false,
          })
        }
        onGenre={(next) =>
          void navigate({
            href: radioBrowseLocation(source, 1, filter, next),
            resetScroll: false,
          })
        }
      />
      <output id="radio-stations" tabIndex={-1} className="sr-only">
        {stationCountLabel(loading, hits.length)}
      </output>
      {connected && loading && !hits.length && (
        <MediaRowsSkeleton label="Loading stations…" />
      )}
      <RadioStationWall hits={hits.slice(paging.start, paging.end)} />
      <BrowsePagination
        page={paging.page}
        pages={paging.pages}
        previous={
          paging.previous
            ? radioBrowseLocation(source, paging.page - 1, filter, genre)
            : undefined
        }
        next={
          paging.next
            ? radioBrowseLocation(source, paging.page + 1, filter, genre)
            : undefined
        }
        disabled={!connected || loading}
        onSelectPage={goToPage}
        onNavigate={(href) => {
          goToPage(radioPageFromHref(href));
        }}
      />
      <SourceProblems summaries={[[source, summary]]} />
      {!loading && !summary.error && !hits.length && (
        <RadioEmptyState
          source={source}
          filter={filter}
          genre={genre}
          text={text}
          connected={connected}
          onClear={() =>
            void navigate({
              href: radioBrowseLocation(source),
              replace: true,
              resetScroll: false,
            }).then(focusSearch)
          }
        />
      )}
    </section>
  );
}
