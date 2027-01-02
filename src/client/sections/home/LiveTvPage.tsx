import {
  Button,
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
} from "@avoid.quest/ui";
import { useDebouncedValue } from "@tanstack/react-pacer";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
  defaultStringifySearch,
  useLocation,
  useNavigate,
} from "@tanstack/react-router";
import { useEffect } from "react";

import { iptvGuideQuery } from "@/api/iptv";
import { BrowsePagination } from "@/components/BrowsePagination";
import { ContentBreadcrumb } from "@/components/ContentBreadcrumb";
import { Strip } from "@/components/ContentFilters";
import { FilterSelect } from "@/components/FilterSelect";
import { MediaRowsSkeleton } from "@/components/LoadingMedia";
import { MediaArtwork } from "@/components/MediaArtwork";
import { MediaList, MediaRow } from "@/components/MediaRow";
import { NoPlaylists } from "@/components/NoPlaylists";
import { PageHeader } from "@/components/PageHeader";
import { DidntLoad } from "@/components/Problem";
import { SearchHere } from "@/page-field";
import { useShell } from "@/sections/shell/shell-context";
import { useSessionGate } from "@/session/session-context";

import type { GuideChannel } from "../../../shared/iptv";
import { providerPageSize } from "../../../shared/providers";
import {
  channelMeta,
  useChannelActions,
  useChannelLogo,
} from "./live-tv-channels";

type LiveTvSearch = { page?: number; filter?: string; group?: string };
const liveTvLocation = ({
  page = 1,
  filter = "",
  group = "",
}: LiveTvSearch = {}) =>
  `/live-tv${defaultStringifySearch({ group: group || undefined, page: page > 1 ? page : undefined, filter: filter || undefined })}`;
const allGroups = "\u0000";

function ChannelLogo({ channel }: { channel: GuideChannel }) {
  return (
    <MediaArtwork thumbnail={useChannelLogo(channel)} title={channel.name} />
  );
}
const readLiveTvSearch = (search: Record<string, unknown>) => ({
  filter: typeof search.filter === "string" ? search.filter.slice(0, 100) : "",
  group: typeof search.group === "string" ? search.group.slice(0, 200) : "",
  requested:
    typeof search.page === "number" &&
    Number.isSafeInteger(search.page) &&
    search.page > 0
      ? search.page
      : 1,
});

function LiveTvFilters({
  filter,
  group,
  groups,
  onFilter,
  onGroup,
}: {
  filter: string;
  group: string;
  groups: string[];
  onFilter: (next: string) => void;
  onGroup: (next: string) => void;
}) {
  return (
    <>
      <SearchHere label="Live TV" value={filter} onChange={onFilter} />
      <Strip label="Live TV filters">
        <FilterSelect
          label="Group"
          value={group || allGroups}
          onChange={(value) => onGroup(value === allGroups ? "" : value)}
          options={[
            { value: allGroups, label: "All groups" },
            ...[...new Set([...groups, ...(group ? [group] : [])])].map(
              (name) => ({ value: name, label: name })
            ),
          ]}
        />
      </Strip>
    </>
  );
}

function LiveTvEmpty({
  hasFilters,
  onClear,
}: {
  hasFilters: boolean;
  onClear: () => void;
}) {
  return (
    <Empty>
      <EmptyHeader>
        <EmptyDescription>
          No channels match. Try another name or group.
        </EmptyDescription>
      </EmptyHeader>
      {hasFilters && (
        <EmptyContent>
          <Button variant="ghost" onClick={onClear}>
            Clear filters
          </Button>
        </EmptyContent>
      )}
    </Empty>
  );
}

function LiveTvChannelList({
  channels,
  group,
  updating,
}: {
  channels: Parameters<typeof channelMeta>[0][];
  group: string;
  updating: boolean;
}) {
  const actions = useChannelActions();
  if (!channels.length) return null;
  return (
    <MediaList
      aria-label="Live TV channels"
      aria-busy={updating}
      className="aria-busy:opacity-60 motion-safe:transition-opacity"
    >
      {channels.map((channel, index) => {
        const { disabled, play, menu } = actions(channel);
        return (
          <MediaRow
            key={channel.id}
            pageFirst={index === 0}
            source={`iptv:${channel.id}`}
            title={channel.name}
            logo
            art={<ChannelLogo channel={channel} />}
            meta={channelMeta(channel, group)}
            primary={{ label: "Play", disabled, onClick: play }}
            menu={menu}
          />
        );
      })}
    </MediaList>
  );
}

const focusLiveTvChannels = () => {
  const heading = document.getElementById("live-tv-channels");
  heading?.focus({ preventScroll: true });
  heading?.scrollIntoView({ block: "start" });
};

const pageFromHref = (href: string) =>
  Number(new URL(href, location.origin).searchParams.get("page") ?? 1);

const channelCountLabel = (ready: boolean, total: number) =>
  ready ? `${total} ${total === 1 ? "channel" : "channels"}` : "";

function useLiveTvGuide(filter: string, group: string, requested: number) {
  const { credentials } = useShell();
  const { connected } = useSessionGate();
  const navigate = useNavigate();
  const [queryFilter] = useDebouncedValue(filter.trim(), { wait: 200 });
  const guide = useQuery({
    ...iptvGuideQuery(credentials, {
      offset: Math.min((requested - 1) * providerPageSize, 40_000),
      group,
      q: queryFilter,
    }),
    enabled: connected,
    placeholderData: keepPreviousData,
    refetchInterval: 60_000,
  });
  const updating = filter.trim() !== queryFilter || guide.isPlaceholderData;
  const channels = guide.data?.channels.slice(0, providerPageSize) ?? [];
  const total = guide.data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / providerPageSize));
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- Core says how many pages there are, and the router goes to the last one.
  useEffect(() => {
    if (guide.data && !updating && requested > pages)
      void navigate({
        href: liveTvLocation({ page: pages, filter, group }),
        replace: true,
        resetScroll: false,
      });
  }, [guide.data, updating, requested, pages, filter, group, navigate]);
  const settled = !!guide.data && !updating && !guide.error;
  const none = settled && !total && !filter && !group;
  const isEmptyMatch =
    settled && !none && requested <= pages && !channels.length;
  return {
    connected,
    guide,
    updating,
    channels,
    total,
    pages,
    none,
    isEmptyMatch,
  };
}

export function LiveTvPage() {
  const { focusSearch } = useShell();
  const search: Record<string, unknown> = useLocation().search;
  const navigate = useNavigate();
  const { filter, group, requested } = readLiveTvSearch(search);
  const {
    connected,
    guide,
    updating,
    channels,
    total,
    pages,
    none,
    isEmptyMatch,
  } = useLiveTvGuide(filter, group, requested);
  const go = (next: LiveTvSearch, replace = false) =>
    navigate({
      href: liveTvLocation({ page: requested, filter, group, ...next }),
      replace,
      resetScroll: false,
    }).then(() => {
      if (!replace) focusLiveTvChannels();
    });
  return (
    <section data-page="Live TV" className="space-y-item min-w-0">
      <PageHeader breadcrumb={<ContentBreadcrumb />} title="Live TV" />
      {none ? (
        <NoPlaylists
          what="channels"
          settings="/settings/couch/sources/live-tv"
        />
      ) : (
        guide.data && (
          <LiveTvFilters
            filter={filter}
            group={group}
            groups={guide.data.groups ?? []}
            onFilter={(next) => go({ page: 1, filter: next }, true)}
            onGroup={(next) => go({ page: 1, group: next }, true)}
          />
        )
      )}
      <output id="live-tv-channels" tabIndex={-1} className="sr-only">
        {channelCountLabel(Boolean(guide.data && !updating), total)}
      </output>
      {guide.error && (
        <DidntLoad
          first
          title="Live TV didn't load"
          error={guide.error}
          onRetry={guide.refetch}
        />
      )}
      {guide.isLoading && <MediaRowsSkeleton label="Loading channels…" />}
      <LiveTvChannelList
        channels={channels}
        group={group}
        updating={updating}
      />
      <BrowsePagination
        page={requested}
        pages={pages}
        previous={
          requested > 1
            ? liveTvLocation({ page: requested - 1, filter, group })
            : undefined
        }
        next={
          requested < pages
            ? liveTvLocation({ page: requested + 1, filter, group })
            : undefined
        }
        disabled={!connected || guide.isFetching || updating}
        onSelectPage={(page) => go({ page })}
        onNavigate={(href) => {
          void go({ page: pageFromHref(href) });
        }}
      />
      {isEmptyMatch && (
        <LiveTvEmpty
          hasFilters={Boolean(filter || group)}
          onClear={() =>
            void go({ page: 1, filter: "", group: "" }, true).then(focusSearch)
          }
        />
      )}
    </section>
  );
}
