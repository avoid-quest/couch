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

export function RadioPage() {
  const { focusSearch } = useShell();
  const { connected } = useSessionGate();
  const { search, searchStr } = useLocation();
  const navigate = useNavigate();
  const source =
    radioBrowseSources.find(
      (value) => value === new URLSearchParams(searchStr).get("radioSource")
    ) ?? "avoid radio";
  const filter =
    typeof search.filter === "string" ? search.filter.slice(0, 200) : "";
  const genre = new URLSearchParams(searchStr).get("genre") ?? "";
  const requestedPage =
    typeof search.page === "number" &&
    Number.isSafeInteger(search.page) &&
    search.page > 0
      ? search.page
      : 1;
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
  const genres = radioLabels((summary.hits ?? []).flatMap(labelsOf)).toSorted(
    (a, b) => a.localeCompare(b)
  );
  const hits = (summary.hits ?? [])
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
  const paging = collectionPagination(hits.length, requestedPage, []);
  const goToPage = (page: number) =>
    void navigate({
      href: radioBrowseLocation(source, page, filter, genre),
      resetScroll: false,
    }).then(() => {
      const heading = document.getElementById("radio-stations");
      heading?.focus({ preventScroll: true });
      heading?.scrollIntoView({ block: "start" });
    });
  return (
    <section data-page="Radio" className="space-y-item min-w-0">
      <PageHeader breadcrumb={<ContentBreadcrumb />} title="Radio" />
      <SearchHere
        label="Radio"
        value={filter}
        onChange={(filter) =>
          void navigate({
            href: radioBrowseLocation(source, 1, filter, genre),
            replace: true,
            resetScroll: false,
          })
        }
      />
      <Strip label="Radio filters">
        <FilterChoice
          label="Source"
          value={source}
          onChange={(source) =>
            void navigate({
              href: radioBrowseLocation(source, 1, filter, genre),
              resetScroll: false,
            })
          }
          options={radioBrowseSources.map((value) => ({
            value,
            label: sourceLabels[value],
          }))}
        />
        {(genres.length > 0 || genre) && (
          <FilterSelect
            label="Genre"
            value={genre || "__all"}
            onChange={(value) =>
              void navigate({
                href: radioBrowseLocation(
                  source,
                  1,
                  filter,
                  value === "__all" ? "" : value
                ),
                resetScroll: false,
              })
            }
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
        )}
      </Strip>
      <output id="radio-stations" tabIndex={-1} className="sr-only">
        {!loading
          ? `${hits.length} ${hits.length === 1 ? "station" : "stations"}`
          : ""}
      </output>
      {connected && loading && !hits.length && (
        <MediaRowsSkeleton label="Loading stations…" />
      )}
      {hits.length ? (
        <Wall even label="Radio stations">
          {hits.slice(paging.start, paging.end).map((hit, index) => (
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
      ) : null}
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
          goToPage(
            Number(new URL(href, location.origin).searchParams.get("page") ?? 1)
          );
        }}
      />
      <SourceProblems summaries={[[source, summary]]} />
      {!loading &&
        !summary.error &&
        !hits.length &&
        (!filter && !genre && source === "Radio playlists" ? (
          <NoPlaylists
            what="radio playlists"
            settings="/settings/couch/sources/radio"
          />
        ) : (
          <Empty>
            <EmptyHeader>
              <EmptyDescription>
                {source === "Radio directory" && text
                  ? `None of the stations listed here match.${connected ? " Type three characters to search the whole directory." : ""}`
                  : filter || genre
                    ? "No stations match. Try another name or genre."
                    : "No stations are available right now. Try another source."}
              </EmptyDescription>
            </EmptyHeader>
            {(filter || genre) && (
              <EmptyContent>
                <Button
                  variant="ghost"
                  onClick={() =>
                    void navigate({
                      href: radioBrowseLocation(source),
                      replace: true,
                      resetScroll: false,
                    }).then(focusSearch)
                  }
                >
                  Clear filters
                </Button>
              </EmptyContent>
            )}
          </Empty>
        ))}
    </section>
  );
}
