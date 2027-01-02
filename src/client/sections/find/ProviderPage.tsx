import {
  Button,
  ButtonLink,
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
} from "@avoid.quest/ui";
import { Link, useNavigate } from "@tanstack/react-router";
import { useEffect, type ReactNode } from "react";

import { hasOnlySound, artShape, type ArtShape } from "@/art-shape";
import {
  readCollectionSearch,
  collectionPagination,
} from "@/collection-pagination";
import { collectionLinks } from "@/collection-target";
import { BigPictureSkeleton } from "@/components/BigPicture";
import { BrowsePagination } from "@/components/BrowsePagination";
import { ContentBreadcrumb } from "@/components/ContentBreadcrumb";
import { Strip } from "@/components/ContentFilters";
import { DetailHeader } from "@/components/DetailHeader";
import {
  MediaRowsSkeleton,
  MediaTilesSkeleton,
} from "@/components/LoadingMedia";
import { MediaContext, mediaSubtitle } from "@/components/MediaContext";
import { MediaTile } from "@/components/MediaTile";
import { DidntLoad } from "@/components/Problem";
import { RelatedCollection } from "@/components/RelatedCollection";
import { Wall } from "@/components/Shelf";
import {
  collectionLocation,
  keepSection,
  useOwnSearch,
} from "@/detail-navigation";
import { isChannelTab, metaLine, pageTitle } from "@/media-caption";
import { browserActions } from "@/original-page";
import { SearchHere } from "@/page-field";
import { ItemNotFound } from "@/sections/details/ItemPage";
import { useHomeVerb } from "@/sections/home/home-rows";
import { useSettingsScope } from "@/sections/settings/settings-scope";
import { useShell } from "@/sections/shell/AppShell";
import { useSessionGate } from "@/session/session-context";

import type { CollectionLink } from "../../../shared/media";
import { movies123Origin } from "../../../shared/movies123";
import type { ProviderId } from "../../../shared/providers";
import { HitList, HitTile, SourceProblems } from "./Hits";
import { filterAfter, NoItems } from "./NoItems";
import { Parts } from "./Parts";
import {
  providerNames,
  useSourceHeader,
  useSourceList,
  type SourceHeader,
} from "./SearchOnlineResults";

export function ProviderPage() {
  const state = useOwnSearch(readCollectionSearch);
  if (!state.provider)
    return (
      <section data-page="Collection">
        <ItemNotFound title="Collection not found" />
      </section>
    );
  return (
    <CollectionPage
      key={`${state.provider}:${state.url}`}
      provider={state.provider}
      url={state.url ?? ""}
      search={state}
    />
  );
}

function CollectionPage({
  provider,
  url,
  search,
}: {
  provider: ProviderId;
  url: string;
  search: ReturnType<typeof readCollectionSearch>;
}) {
  const { available, openProvider, current, section } = useShell();
  const { connected } = useSessionGate();
  const navigate = useNavigate();
  const cursor = search.cursors.at(-1);
  const list = useSourceList({ provider, url, cursor, isPaged: true });
  const { summary } = list;
  const { page } = summary;
  const found = useSourceHeader(list, {
    provider,
    url,
    context: search.context,
  }) ?? {
    title: providerNames[provider],
    source: providerNames[provider],
    description: page?.description,
  };
  const tab = provider === "youtube" && isChannelTab(found.title);
  const collection = {
    ...found,
    title: tab ? pageTitle(found.title) : found.title,
  };
  const holder = search.context ?? page?.item?.collection ?? page?.parent;
  const trail =
    holder &&
    !("parent" in holder && holder.parent) &&
    holder.title === collection.title
      ? undefined
      : holder;
  const channel =
    page?.item?.kind === "channel" ||
    tab ||
    (provider === "twitch" &&
      !!url &&
      !new URL(url).pathname.startsWith("/directory"));
  const shape = artShape(
    providerNames[provider],
    channel
      ? "channel"
      : collection.single
        ? (search.context ?? page?.item?.collection)
          ? "episode"
          : "media"
        : "collection"
  );
  const cold = connected && summary.loading && !page;
  const path = url ? new URL(page?.item?.url ?? url).pathname : "";
  const posterCatalogue =
    (provider === "streamingcommunity" &&
      (!url ||
        /^\/(?:[a-z]{2}\/)?(?:archive|browse\/genre)\/?$/u.test(path))) ||
    (provider === "movies123" &&
      (!url ||
        path === "/" ||
        /^\/(?:(?:movies|tv-series)(?:\/{1,2}[1-9]\d{0,3})?|home)\/?$/u.test(
          path
        ))) ||
    (provider === "animesaturn" &&
      (!url ||
        path === "/" ||
        /^\/anime(?:\/page\/[1-9]\d*)?\/?$/u.test(path))) ||
    (provider === "animeunity" &&
      (!url || path === "/" || /^\/archivio\/?$/u.test(path)));
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- A poster that has the focus stays in sight when more come.
  useEffect(() => {
    if (!posterCatalogue) return;
    const frame = requestAnimationFrame(() => {
      const active = document.activeElement;
      if (active instanceof HTMLElement && active.matches("[data-media-tile]"))
        active.scrollIntoView({ block: "nearest", inline: "nearest" });
    });
    return () => cancelAnimationFrame(frame);
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Posters that come move the one that has the focus.
  }, [posterCatalogue, summary.hits]);
  const source = current?.source.replace(/^web:/u, "");
  const hits = (summary.hits ?? []).filter((hit) =>
    `${hit.title} ${hit.meta}`
      .toLocaleLowerCase()
      .includes(search.filter.trim().toLocaleLowerCase())
  );
  const paging = collectionPagination(
    hits.length,
    search.page,
    search.cursors,
    page?.nextCursor
  );
  const currentId = hits.find((hit) => hit.url === source)?.id;
  const emptyRoot =
    !url &&
    connected &&
    !summary.loading &&
    !summary.error &&
    !summary.hits?.length;
  const episodeList =
    (provider === "movies123" && /^\/season\/[\w-]+-\d+\/?$/u.test(path)) ||
    /\/season-\d+|\/ContentSet-/u.test(url) ||
    (["streamingcommunity", "animesaturn", "animeunity"].includes(provider) &&
      page?.item?.kind === "collection" &&
      !!page.items.length &&
      page.items.every((item) => item.kind === "media"));
  const seasonList =
    provider === "streamingcommunity" &&
    /\/titles\/\d+/u.test(url) &&
    !!page?.items.length &&
    page.items.every((item) => item.kind === "collection");
  const channelParts =
    provider === "youtube" &&
    !!page?.items.length &&
    page.items.every((item) => item.kind === "collection") &&
    page.items.some((item) => /\/videos\/?$/u.test(item.url));
  const parts = page && (channelParts || seasonList) ? page.items : undefined;
  const filterable =
    !parts &&
    ((summary.hits?.length ?? 0) > filterAfter ||
      paging.previous ||
      paging.next ||
      !!search.filter);
  const tracks =
    (provider === "bandcamp" || provider === "soundcloud") &&
    !!url &&
    !!hits.length &&
    hits.every((hit) => !hit.collection);
  let noun = "Items";
  if (provider === "bandcamp")
    noun = !url
      ? "Albums"
      : hits.some((hit) => hit.collection)
        ? "Releases"
        : "Tracks";
  else if (episodeList) noun = "Episodes";
  else if (seasonList) noun = "Seasons";
  const locationFor = (changes: {
    cursors?: string[];
    page?: number;
    filter?: string;
    part?: string;
  }) =>
    keepSection(
      collectionLocation(
        { provider, url, collection: search.context },
        { ...search, ...changes }
      ),
      search.from ? section : undefined
    );
  const href = (direction: "previous" | "next") =>
    locationFor({
      ...(paging.remote
        ? {
            cursors:
              direction === "previous"
                ? search.cursors.slice(0, -1)
                : [...search.cursors, page?.nextCursor ?? ""].filter(Boolean),
            page: 1,
          }
        : { page: paging.page + (direction === "previous" ? -1 : 1) }),
    });
  const refine = (changes: { filter: string; part?: string }) =>
    void navigate({
      href: locationFor({ page: 1, ...changes }),
      replace: true,
      resetScroll: false,
      state: (previous) => previous,
    });
  const goToPage = (address: string) => {
    void navigate({ href: address, resetScroll: false }).then(() => {
      const heading = document.getElementById("collection-items");
      heading?.focus({ preventScroll: true });
      heading?.scrollIntoView({ block: "start" });
    });
  };
  const pager = (
    <BrowsePagination
      page={paging.page}
      pages={paging.pages}
      previous={paging.previous ? href("previous") : undefined}
      next={paging.next ? href("next") : undefined}
      disabled={!connected || summary.loading}
      onNavigate={goToPage}
      onSelectPage={(to) => goToPage(locationFor({ page: to }))}
    />
  );
  return (
    <section data-page="Collection" className="min-w-0 space-y-6">
      {cold && url ? (
        <BigPictureSkeleton
          low
          above={
            <ContentBreadcrumb
              title={collection.title}
              provider={provider}
              collection={trail}
            />
          }
        />
      ) : (
        <CollectionHeader
          collection={collection}
          canPlay={available}
          shape={shape}
          within={trail}
          trail={
            <ContentBreadcrumb
              title={collection.title}
              url={url}
              provider={provider}
              collection={trail}
            />
          }
        />
      )}
      {!connected && (
        <output className="text-muted-foreground block text-sm">
          Connect to Couch to load this collection.
        </output>
      )}
      {emptyRoot && <EmptyRoot provider={provider} />}
      {!collection.single && !emptyRoot && (
        <>
          {filterable && (
            <SearchHere
              label={paging.remote ? "This page" : collection.title}
              value={search.filter}
              onChange={(filter) => refine({ filter })}
            />
          )}
          {((provider === "twitch" && !url) ||
            (provider === "movies123" && posterCatalogue)) && (
            <Strip label="Collection filters">
              {provider === "twitch" && !url && (
                <ButtonLink
                  variant="ghost"
                  render={
                    <Link
                      to={keepSection(
                        collectionLocation({
                          provider,
                          url: "https://www.twitch.tv/directory",
                        }),
                        section
                      )}
                    />
                  }
                >
                  Categories
                </ButtonLink>
              )}
              {provider === "movies123" && posterCatalogue && (
                <>
                  <ButtonLink
                    variant="ghost"
                    render={
                      <Link
                        to={keepSection(
                          collectionLocation({
                            provider,
                            url: `${url ? new URL(url).origin : movies123Origin}/movies/`,
                          }),
                          section
                        )}
                      />
                    }
                  >
                    Movies
                  </ButtonLink>
                  <ButtonLink
                    variant="ghost"
                    render={
                      <Link
                        to={keepSection(
                          collectionLocation({
                            provider,
                            url: `${url ? new URL(url).origin : movies123Origin}/tv-series/`,
                          }),
                          section
                        )}
                      />
                    }
                  >
                    TV series
                  </ButtonLink>
                </>
              )}
            </Strip>
          )}
          <h2 id="collection-items" tabIndex={-1} className="sr-only">
            <output>
              {cold || parts
                ? ""
                : `${hits.length} ${noun.toLocaleLowerCase().replace(/s$/u, hits.length === 1 ? "" : "s")}${paging.remote ? " on this page" : ""}`}
            </output>
          </h2>
          {cold && !posterCatalogue && <MediaRowsSkeleton />}
          {parts ? (
            <Parts
              provider={provider}
              parts={parts}
              label={seasonList ? "Seasons" : "What the channel has"}
              title={collection.title}
              chosen={search.part}
              filter={search.filter}
              onChange={refine}
            />
          ) : posterCatalogue ? (
            <Wall label={`${collection.title} ${noun.toLocaleLowerCase()}`}>
              {cold && <MediaTilesSkeleton shape="poster" />}
              {hits.slice(paging.start, paging.end).map((hit, index) => {
                const item = page?.items.find((other) => other.url === hit.url);
                return (
                  item && (
                    <MediaTile
                      key={hit.id}
                      data-page-first={index === 0 || undefined}
                      title={hit.title}
                      meta={metaLine(mediaSubtitle(item))}
                      thumbnail={hit.thumbnail}
                      images={hit.images}
                      source={hit.url}
                      shape="poster"
                      aria-label={`Open ${hit.title}`}
                      data-hit-id={hit.id}
                      menu={hit.actions}
                      href={collectionLocation(item)}
                      onClick={() => openProvider(item)}
                    />
                  )
                );
              })}
            </Wall>
          ) : !tracks && !!hits.length ? (
            <Wall
              even
              label={`${collection.title} ${noun.toLocaleLowerCase()}`}
            >
              {hits.slice(paging.start, paging.end).map((hit, index) => (
                <HitTile
                  key={hit.id}
                  hit={hit}
                  showSource={false}
                  pageFirst={index === 0}
                />
              ))}
            </Wall>
          ) : (
            <HitList
              showSource={false}
              pageFirst
              hits={hits.slice(paging.start, paging.end)}
              currentId={currentId}
              numberOf={
                tracks
                  ? (hit) => (summary.hits ?? []).indexOf(hit) + 1
                  : undefined
              }
              pageLinks={[
                url,
                collection.creator?.url,
                ...collectionLinks(holder).map((link) => link.url),
              ]}
              label={`${collection.title} ${noun.toLocaleLowerCase()}`}
            />
          )}
          {connected &&
            !parts &&
            !summary.loading &&
            !summary.error &&
            !hits.length && (
              <NoItems
                filter={search.filter}
                onClear={() => refine({ filter: "" })}
              />
            )}
          {pager}
        </>
      )}
      {summary.error &&
      summary.errorMessage &&
      moved.test(summary.errorMessage) ? (
        <MovedSource
          name={providerNames[provider]}
          message={summary.errorMessage.replace(moved, "")}
          retry={summary.retry}
        />
      ) : (
        <SourceProblems summaries={[[providerNames[provider], summary]]} />
      )}
      {collection.single && (
        <RelatedCollection
          collection={search.context ?? page?.item?.collection}
          creator={page?.item?.creator}
          currentUrl={page?.item?.url ?? url}
        />
      )}
    </section>
  );
}

function CollectionHeader({
  collection: c,
  canPlay,
  shape,
  within,
  trail,
}: {
  collection: SourceHeader;
  canPlay: boolean;
  shape: ArtShape;
  within?: CollectionLink;
  trail: ReactNode;
}) {
  const disabled = !canPlay || c.disabled;
  const homeVerb = useHomeVerb();
  const own = c.creator;
  const creator =
    own &&
    own.url !== c.url &&
    !collectionLinks(c.context).some((link) => link.url === own.url)
      ? own
      : undefined;
  return (
    <DetailHeader
      trail={trail}
      context={<MediaContext creator={creator} />}
      title={c.title}
      meta={mediaSubtitle({
        subtitle: c.subtitle,
        creator: c.creator,
        collection: c.context,
      })}
      description={c.description}
      thumbnail={c.thumbnail}
      images={c.images}
      shape={shape}
      position={c.position}
      duration={c.duration}
      play={
        c.playAll && {
          label: c.playLabel ?? (c.single ? "Play" : "Play all"),
          run: c.playAll,
          disabled,
        }
      }
      fromStart={c.fromStart && { run: c.fromStart, disabled }}
      next={c.playNext && { run: c.playNext, disabled: c.disabled }}
      queue={
        c.queueAll && {
          label: c.single ? "Queue" : "Queue all",
          run: c.queueAll,
          disabled: c.disabled,
        }
      }
      save={c.save && { ...c.save, disabled: c.disabled || c.save.disabled }}
      playOn={
        c.playOn && {
          run: c.playOn,
          disabled,
          soundOnly: hasOnlySound(c.source),
        }
      }
      more={[
        ...(c.url && !c.single
          ? homeVerb({ url: c.url, title: c.title }, within)
          : []),
        ...browserActions(c.url),
      ]}
    />
  );
}

const moved = / Set it in Settings → Sources\.$/u;
function MovedSource({
  name,
  message,
  retry,
}: {
  name: string;
  message: string;
  retry?: () => void;
}) {
  const { administrator } = useSettingsScope();
  return (
    <DidntLoad title={`${name} didn't load`} error={message} onRetry={retry}>
      {administrator && (
        <ButtonLink
          data-page-first
          variant="secondary"
          render={<Link to="/settings/couch/sources/streaming-community" />}
        >
          Set site address
        </ButtonLink>
      )}
    </DidntLoad>
  );
}

function EmptyRoot({ provider }: { provider: ProviderId }) {
  const { scopeSearch } = useShell();
  const name = providerNames[provider];
  return (
    <Empty>
      <EmptyHeader>
        <EmptyDescription>
          {provider === "youtube"
            ? "Search YouTube above, or paste a channel, playlist or video link."
            : `Search ${name} above, or paste a ${name} link.`}
        </EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button data-page-first onClick={() => scopeSearch(name)}>
          Search {name}
        </Button>
      </EmptyContent>
    </Empty>
  );
}
