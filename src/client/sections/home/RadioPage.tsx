import { radioLabels } from "../../../shared/radio";
import { MediaRowsSkeleton } from "@/components/LoadingMedia";
import { offline } from "@/copy";
import { useSessionGate } from "@/session/session-context";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader } from "@/components/ui/empty";
import { Button } from "@avoid.quest/ui";
import { useCallback, useState } from "react";
import { useDebouncedValue } from "@tanstack/react-pacer";
import { FilterBar, FilterChoice, FilterInput } from "@/components/ContentFilters";
import { FilterSelect } from "@/components/FilterSelect";
import { ContentBreadcrumb } from "@/components/ContentBreadcrumb";
import { PageHeader } from "@/components/PageHeader";
import { NoPlaylists } from "@/components/NoPlaylists";
import { HitList, SourceProblems } from "@/sections/find/Hits";
import { SearchRadioResults } from "@/sections/find/SearchRadioResults";
import type { SearchResultSummary } from "@/sections/find/SearchOnlineResults";
import { useShell } from "@/sections/shell/shell-context";
import { useLocation, useNavigate } from "@tanstack/react-router";
import { radioBrowseLocation, radioBrowseSources } from "@/radio-navigation";
import { collectionPagination } from "@/collection-pagination";
import { BrowsePagination } from "@/components/BrowsePagination";

// The sources as tabs under Radio, which names them already: Couch's built-in station list, the admin's playlists, and
// the public directory.
const sourceLabels = {
  "avoid radio": "Built-in",
  "Radio playlists": "Playlists",
  "Radio directory": "Directory",
} as const satisfies Record<(typeof radioBrowseSources)[number], string>;

/** Every station, which Home's Radio heading opens: its source and Filter, then the stations and, past one page, a pager. */
export function RadioPage() {
  const { credentials, available } = useShell();
  const { state, connected, run } = useSessionGate();
  const { search, searchStr } = useLocation();
  const navigate = useNavigate();
  const source =
    radioBrowseSources.find(
      (value) => value === new URLSearchParams(searchStr).get("radioSource"),
    ) ?? "avoid radio";
  const filter = typeof search.filter === "string" ? search.filter.slice(0, 200) : "";
  const genre = new URLSearchParams(searchStr).get("genre") ?? "";
  const requestedPage =
    typeof search.page === "number" && Number.isSafeInteger(search.page) && search.page > 0
      ? search.page
      : 1;
  // The directory lists only its most-clicked stations, so its filter searches it, from three characters as Search's
  // suggestions do; Core takes at most 100.
  const typed = filter.trim().slice(0, 100);
  const wanted = source === "Radio directory" && typed.length >= 3 ? typed : "";
  // Each search is two reads of a public directory, and what is listed filters at once, so slow typing counts as one.
  const [settled] = useDebouncedValue(wanted, { wait: 500 });
  const asked = wanted && settled;
  const [reported, setReported] = useState<{
    source: string;
    asked: string;
    summary: SearchResultSummary;
  } | null>(null);
  // The stations shown stay, filtered here, until the directory answers the next search; while Couch is away it can't.
  const report = useCallback(
    (name: string, summary: SearchResultSummary) =>
      setReported((current) => {
        const unanswered = !summary.hits?.length && (summary.loading || !connected);
        return unanswered && current?.source === name
          ? { ...current, summary: { ...summary, hits: current.summary.hits } }
          : { source: name, asked, summary };
      }),
    [asked, connected],
  );
  const summary = reported?.source === source ? reported.summary : null;
  const loading = !summary || summary.loading || (connected && asked !== wanted);
  const text = wanted && reported?.asked === wanted ? "" : filter.trim().toLocaleLowerCase();
  const labels = (hit: NonNullable<SearchResultSummary["hits"]>[number]) =>
    radioLabels([...(hit.radio?.tags ?? []), ...(hit.radio?.categories ?? [])]);
  const genres = radioLabels((summary?.hits ?? []).flatMap(labels)).sort((a, b) =>
    a.localeCompare(b),
  );
  const hits = (summary?.hits ?? [])
    .filter(
      (hit) =>
        (!genre || labels(hit).some((label) => label.toLowerCase() === genre.toLowerCase())) &&
        [hit.title, hit.meta, hit.radio?.host, hit.radio?.group, ...labels(hit)]
          .join(" ")
          .toLocaleLowerCase()
          .includes(text),
    )
    .map((hit) => ({
      ...hit,
      meta: hit.meta
        .split(" · ")
        .filter((part) => part !== source)
        .join(" · "),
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
    <section data-page="Radio" className="min-w-0 space-y-6">
      <PageHeader breadcrumb={<ContentBreadcrumb />} title="Radio" />
      {!connected && (
        <p className="text-sm text-muted-foreground" role="status">
          {offline(state?.installationName)}
        </p>
      )}
      <FilterBar label="Radio filters">
        <FilterChoice
          label="Source"
          value={source}
          onChange={(source) =>
            void navigate({
              href: radioBrowseLocation(source, 1, filter, genre),
              resetScroll: false,
            })
          }
          options={radioBrowseSources.map((value) => ({ value, label: sourceLabels[value] }))}
        />
        {(genres.length > 0 || genre) && (
          <FilterSelect
            label="Genre"
            value={genre || "__all"}
            onChange={(value) =>
              void navigate({
                href: radioBrowseLocation(source, 1, filter, value === "__all" ? "" : value),
                resetScroll: false,
              })
            }
            options={[
              { value: "__all", label: "All genres" },
              ...radioLabels([...genres, ...(genre ? [genre] : [])]).map((value) => ({
                value,
                label: value,
              })),
            ]}
          />
        )}
        <FilterInput
          label="Filter stations"
          value={filter}
          onChange={(filter) =>
            void navigate({
              href: radioBrowseLocation(source, 1, filter, genre),
              replace: true,
              resetScroll: false,
            })
          }
        />
      </FilterBar>
      <p id="radio-stations" tabIndex={-1} role="status" className="sr-only">
        {!loading ? `${hits.length} ${hits.length === 1 ? "station" : "stations"}` : ""}
      </p>
      {connected && loading && !hits.length && (
        <MediaRowsSkeleton compact label="Loading stations…" />
      )}
      {hits.length ? (
        <HitList
          showSource={false}
          pageFirst
          hits={hits.slice(paging.start, paging.end)}
          compact
          label="Radio stations"
        />
      ) : null}
      <BrowsePagination
        page={paging.page}
        pages={paging.pages}
        previous={
          paging.previous ? radioBrowseLocation(source, paging.page - 1, filter, genre) : undefined
        }
        next={paging.next ? radioBrowseLocation(source, paging.page + 1, filter, genre) : undefined}
        disabled={!connected || loading}
        onSelectPage={goToPage}
        onNavigate={(event, href) => {
          if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
            return;
          event.preventDefault();
          goToPage(Number(new URL(href, location.origin).searchParams.get("page") ?? 1));
        }}
      />
      {summary && <SourceProblems summaries={[[source, summary]]} />}
      {!loading &&
        !summary.error &&
        !hits.length &&
        (!filter && !genre && source === "Radio playlists" ? (
          <NoPlaylists what="radio playlists" settings="/settings/couch/sources/radio" />
        ) : (
          <Empty className="py-0">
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
                    }).then(() =>
                      document
                        .querySelector<HTMLInputElement>('input[aria-label="Filter stations"]')
                        ?.focus(),
                    )
                  }
                >
                  Clear filters
                </Button>
              </EmptyContent>
            )}
          </Empty>
        ))}
      <SearchRadioResults
        origin={credentials.origin}
        token={credentials.token}
        connected={connected}
        canPlay={available}
        active
        onCommand={run}
        browse
        source={source}
        query={asked}
        onResults={report}
      />
    </section>
  );
}
