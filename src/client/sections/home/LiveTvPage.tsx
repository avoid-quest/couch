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
export function LiveTvPage() {
  const { credentials, focusSearch } = useShell();
  const { connected } = useSessionGate();
  const search: Record<string, unknown> = useLocation().search;
  const navigate = useNavigate();
  const filter =
    typeof search.filter === "string" ? search.filter.slice(0, 100) : "";
  const [queryFilter] = useDebouncedValue(filter.trim(), { wait: 200 });
  const group =
    typeof search.group === "string" ? search.group.slice(0, 200) : "";
  const requested =
    typeof search.page === "number" &&
    Number.isSafeInteger(search.page) &&
    search.page > 0
      ? search.page
      : 1;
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
  const actions = useChannelActions();
  const none =
    !!guide.data && !updating && !guide.error && !total && !filter && !group;
  const go = (next: LiveTvSearch, replace = false) =>
    navigate({
      href: liveTvLocation({ page: requested, filter, group, ...next }),
      replace,
      resetScroll: false,
    }).then(() => {
      if (replace) return;
      const heading = document.getElementById("live-tv-channels");
      heading?.focus({ preventScroll: true });
      heading?.scrollIntoView({ block: "start" });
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
          <>
            <SearchHere
              label="Live TV"
              value={filter}
              onChange={(next) => go({ page: 1, filter: next }, true)}
            />
            <Strip label="Live TV filters">
              <FilterSelect
                label="Group"
                value={group || allGroups}
                onChange={(value) =>
                  go({ page: 1, group: value === allGroups ? "" : value }, true)
                }
                options={[
                  { value: allGroups, label: "All groups" },
                  ...[
                    ...new Set([
                      ...(guide.data?.groups ?? []),
                      ...(group ? [group] : []),
                    ]),
                  ].map((name) => ({ value: name, label: name })),
                ]}
              />
            </Strip>
          </>
        )
      )}
      <output id="live-tv-channels" tabIndex={-1} className="sr-only">
        {guide.data && !updating
          ? `${total} ${total === 1 ? "channel" : "channels"}`
          : ""}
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
      {!!channels.length && (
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
      )}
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
          void go({
            page: Number(
              new URL(href, location.origin).searchParams.get("page") ?? 1
            ),
          });
        }}
      />
      {!none &&
        guide.data &&
        !updating &&
        requested <= pages &&
        !guide.error &&
        !channels.length && (
          <Empty>
            <EmptyHeader>
              <EmptyDescription>
                No channels match. Try another name or group.
              </EmptyDescription>
            </EmptyHeader>
            {(filter || group) && (
              <EmptyContent>
                <Button
                  variant="ghost"
                  onClick={() =>
                    void go({ page: 1, filter: "", group: "" }, true).then(
                      focusSearch
                    )
                  }
                >
                  Clear filters
                </Button>
              </EmptyContent>
            )}
          </Empty>
        )}
    </section>
  );
}
