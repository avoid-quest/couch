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
import type { ProviderId } from "../../../shared/providers";
import {
  catalogueLinks,
  filtered,
  hasPosters,
  isTrackList,
  isTwitchChannel,
  nounFor,
  partsIn,
  type Catalogue,
} from "./catalogues";
import { HitList, HitTile, SourceProblems } from "./Hits";
import { filterAfter, NoItems } from "./NoItems";
import { Parts } from "./Parts";
import {
  providerNames,
  useSourceList,
  type SearchHit,
} from "./SearchOnlineResults";
import { useSourceHeader, type SourceHeader } from "./source-header";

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

type Search = ReturnType<typeof readCollectionSearch>;
type Summary = ReturnType<typeof useSourceList>["summary"];

function useCollection(
  list: ReturnType<typeof useSourceList>,
  catalogue: Catalogue,
  context: Search["context"]
) {
  const { provider, url, page } = catalogue;
  const found = useSourceHeader(list, { provider, url, context });
  const isTab = provider === "youtube" && isChannelTab(found.title);
  const title = isTab ? pageTitle(found.title) : found.title;
  const within = context ?? page?.item?.collection;
  const holder = within ?? page?.parent;
  const isNamedAlike =
    !!holder &&
    !("parent" in holder && holder.parent) &&
    holder.title === title;
  const isChannel =
    page?.item?.kind === "channel" || isTab || isTwitchChannel(catalogue);
  const single = within ? "episode" : "media";
  const kind = found.single ? single : "collection";
  return {
    collection: { ...found, title },
    within,
    holder,
    trail: isNamedAlike ? undefined : holder,
    shape: artShape(providerNames[provider], isChannel ? "channel" : kind),
  };
}

function useFocusedPosterInSight(isWall: boolean, hits: Summary["hits"]) {
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- A poster that has the focus stays in sight when more come.
  useEffect(() => {
    if (!isWall) return;
    const frame = requestAnimationFrame(() => {
      const active = document.activeElement;
      if (active instanceof HTMLElement && active.matches("[data-media-tile]"))
        active.scrollIntoView({ block: "nearest", inline: "nearest" });
    });
    return () => cancelAnimationFrame(frame);
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Posters that come move the one that has the focus.
  }, [isWall, hits]);
}

function useMoves({ provider, url }: Catalogue, search: Search) {
  const { section } = useShell();
  const navigate = useNavigate();
  const addressWith = (
    changes: Partial<Pick<Search, "cursors" | "page" | "filter" | "part">>
  ) =>
    keepSection(
      collectionLocation(
        { provider, url, collection: search.context },
        { ...search, ...changes }
      ),
      search.from ? section : undefined
    );
  const refine = (changes: { filter: string; part?: string }) =>
    void navigate({
      href: addressWith({ page: 1, ...changes }),
      replace: true,
      resetScroll: false,
      state: (previous) => previous,
    });
  const goTo = (address: string) => {
    void navigate({ href: address, resetScroll: false }).then(() => {
      const heading = document.getElementById("collection-items");
      heading?.focus({ preventScroll: true });
      heading?.scrollIntoView({ block: "start" });
    });
  };
  return { addressWith, refine, goTo };
}
type Paging = ReturnType<typeof collectionPagination>;

function Pager({
  paging,
  cursors,
  nextCursor,
  disabled,
  moves: { addressWith, goTo },
}: {
  paging: Paging;
  cursors: string[];
  nextCursor?: string;
  disabled: boolean;
  moves: ReturnType<typeof useMoves>;
}) {
  const { page, remote } = paging;
  const previous = remote
    ? { cursors: cursors.slice(0, -1), page: 1 }
    : { page: page - 1 };
  const next = remote
    ? { cursors: [...cursors, nextCursor ?? ""].filter(Boolean), page: 1 }
    : { page: page + 1 };
  return (
    <BrowsePagination
      page={page}
      pages={paging.pages}
      previous={paging.previous ? addressWith(previous) : undefined}
      next={paging.next ? addressWith(next) : undefined}
      disabled={disabled}
      onNavigate={goTo}
      onSelectPage={(to) => goTo(addressWith({ page: to }))}
    />
  );
}

function CatalogueLinks({ catalogue }: { catalogue: Catalogue }) {
  const { section } = useShell();
  const { provider } = catalogue;
  const links = catalogueLinks(catalogue);
  if (!links.length) return null;
  return (
    <Strip label="Collection filters">
      {links.map(({ label, url }) => (
        <ButtonLink
          key={url}
          variant="ghost"
          render={
            <Link
              to={keepSection(collectionLocation({ provider, url }), section)}
            />
          }
        >
          {label}
        </ButtonLink>
      ))}
    </Strip>
  );
}

function PosterWall({
  label,
  hits,
  page,
  isCold,
}: {
  label: string;
  hits: SearchHit[];
  page: Catalogue["page"];
  isCold: boolean;
}) {
  const { openProvider } = useShell();
  return (
    <Wall label={label}>
      {isCold && <MediaTilesSkeleton shape="poster" />}
      {hits.map((hit, index) => {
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
  );
}

function ShownHits({
  catalogue,
  label,
  hits,
  paging,
  all,
  pageLinks,
  isCold,
}: {
  catalogue: Catalogue;
  label: string;
  hits: SearchHit[];
  paging: Paging;
  all: SearchHit[];
  pageLinks: (string | undefined)[];
  isCold: boolean;
}) {
  const { current } = useShell();
  const shown = hits.slice(paging.start, paging.end);
  if (hasPosters(catalogue))
    return (
      <PosterWall
        label={label}
        hits={shown}
        page={catalogue.page}
        isCold={isCold}
      />
    );
  const isNumbered = isTrackList(catalogue, hits);
  if (!isNumbered && hits.length)
    return (
      <Wall even label={label}>
        {shown.map((hit, index) => (
          <HitTile
            key={hit.id}
            hit={hit}
            showSource={false}
            pageFirst={index === 0}
          />
        ))}
      </Wall>
    );
  const source = current?.source.replace(/^web:/u, "");
  return (
    <HitList
      showSource={false}
      pageFirst
      hits={shown}
      currentId={hits.find((hit) => hit.url === source)?.id}
      numberOf={isNumbered ? (hit) => all.indexOf(hit) + 1 : undefined}
      pageLinks={pageLinks}
      label={label}
    />
  );
}

function ItemsHeading({ children }: { children: ReactNode }) {
  return (
    <h2 id="collection-items" tabIndex={-1} className="sr-only">
      <output>{children}</output>
    </h2>
  );
}

function CollectionItems({
  catalogue,
  summary,
  title,
  pageLinks,
  search,
  isCold,
  isSettled,
}: {
  catalogue: Catalogue;
  summary: Summary;
  title: string;
  pageLinks: (string | undefined)[];
  search: Search;
  isCold: boolean;
  isSettled: boolean;
}) {
  const { connected } = useSessionGate();
  const moves = useMoves(catalogue, search);
  const { provider, page } = catalogue;
  const nextCursor = page?.nextCursor;
  const { filter, cursors } = search;
  const all = summary.hits ?? [];
  const hits = filtered(all, filter);
  const paging = collectionPagination(
    hits.length,
    search.page,
    cursors,
    nextCursor
  );
  const parts = partsIn(catalogue);
  const noun = nounFor(catalogue, hits);
  const counted = hits.length === 1 ? noun.slice(0, -1) : noun;
  const count = `${hits.length} ${counted}${paging.remote ? " on this page" : ""}`;
  const isLong = all.length > filterAfter || paging.previous || paging.next;
  return (
    <>
      {!parts && (isLong || filter) && (
        <SearchHere
          label={paging.remote ? "This page" : title}
          value={filter}
          onChange={(next) => moves.refine({ filter: next })}
        />
      )}
      <CatalogueLinks catalogue={catalogue} />
      <ItemsHeading>{!isCold && !parts && count}</ItemsHeading>
      {isCold && !hasPosters(catalogue) && <MediaRowsSkeleton />}
      {parts ? (
        <Parts
          provider={provider}
          parts={parts.items}
          label={parts.label}
          title={title}
          chosen={search.part}
          filter={filter}
          onChange={moves.refine}
        />
      ) : (
        <ShownHits
          catalogue={catalogue}
          label={`${title} ${noun}`}
          hits={hits}
          paging={paging}
          all={all}
          pageLinks={pageLinks}
          isCold={isCold}
        />
      )}
      {isSettled && !parts && !hits.length && (
        <NoItems filter={filter} onClear={() => moves.refine({ filter: "" })} />
      )}
      <Pager
        paging={paging}
        cursors={cursors}
        nextCursor={nextCursor}
        disabled={!connected || summary.loading}
        moves={moves}
      />
    </>
  );
}

function CollectionProblem({
  provider,
  summary,
}: {
  provider: ProviderId;
  summary: Summary;
}) {
  const name = providerNames[provider];
  const { error, errorMessage, retry } = summary;
  return error && errorMessage && moved.test(errorMessage) ? (
    <MovedSource
      name={name}
      message={errorMessage.replace(moved, "")}
      retry={retry}
    />
  ) : (
    <SourceProblems summaries={[[name, summary]]} />
  );
}

function CollectionPage({
  provider,
  url,
  search,
}: {
  provider: ProviderId;
  url: string;
  search: Search;
}) {
  const { available } = useShell();
  const { connected } = useSessionGate();
  const cursor = search.cursors.at(-1);
  const list = useSourceList({ provider, url, cursor, isPaged: true });
  const { summary } = list;
  const { page } = summary;
  const catalogue = { provider, url, page };
  const { collection, within, holder, trail, shape } = useCollection(
    list,
    catalogue,
    search.context
  );
  useFocusedPosterInSight(hasPosters(catalogue), summary.hits);
  const item = page?.item;
  const isCold = connected && summary.loading && !page;
  const isSettled = connected && !summary.loading && !summary.error;
  const isEmptyRoot = !url && isSettled && !summary.hits?.length;
  const crumb = { title: collection.title, provider, collection: trail };
  return (
    <section data-page="Collection" className="min-w-0 space-y-6">
      {isCold && url ? (
        <BigPictureSkeleton low above={<ContentBreadcrumb {...crumb} />} />
      ) : (
        <CollectionHeader
          collection={collection}
          canPlay={available}
          shape={shape}
          within={trail}
          trail={<ContentBreadcrumb {...crumb} url={url} />}
        />
      )}
      {!connected && (
        <output className="text-muted-foreground block text-sm">
          Connect to Couch to load this collection.
        </output>
      )}
      {isEmptyRoot && <EmptyRoot provider={provider} />}
      {!collection.single && !isEmptyRoot && (
        <CollectionItems
          catalogue={catalogue}
          summary={summary}
          title={collection.title}
          pageLinks={[
            url,
            collection.creator?.url,
            ...collectionLinks(holder).map((link) => link.url),
          ]}
          search={search}
          isCold={isCold}
          isSettled={isSettled}
        />
      )}
      <CollectionProblem provider={provider} summary={summary} />
      {collection.single && (
        <RelatedCollection
          collection={within}
          creator={item?.creator}
          currentUrl={item?.url ?? url}
        />
      )}
    </section>
  );
}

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
