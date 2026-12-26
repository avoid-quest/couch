import { MediaRowsSkeleton } from "@/components/LoadingMedia";
import { useDebouncedValue } from "@tanstack/react-pacer";
import { useEffect } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { defaultStringifySearch, useLocation, useNavigate } from "@tanstack/react-router";
import { offline, TRY_AGAIN } from "@/copy";
import { iptvGuideQuery } from "@/api/iptv";
import { providerPageSize } from "../../../shared/providers";
import { BrowsePagination } from "@/components/BrowsePagination";
import { ContentBreadcrumb } from "@/components/ContentBreadcrumb";
import { MediaArtwork } from "@/components/MediaArtwork";
import { MediaList, MediaRow } from "@/components/MediaRow";
import { NoPlaylists } from "@/components/NoPlaylists";
import { PageHeader } from "@/components/PageHeader";
import { Alert, AlertAction, AlertDescription } from "@/components/ui/alert";
import { Button } from "@avoid.quest/ui";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader } from "@/components/ui/empty";
import { FilterBar, FilterInput } from "@/components/ContentFilters";
import { FilterSelect } from "@/components/FilterSelect";
import { useShell } from "@/sections/shell/shell-context";
import { useSessionGate } from "@/session/session-context";
import type { GuideChannel } from "../../../shared/iptv";
import { searchError } from "@/sections/find/SearchOnlineResults";
import { channelMeta, useChannelActions, useChannelLogo } from "./live-tv-channels";

type LiveTvSearch = { page?: number; filter?: string; group?: string };
const liveTvLocation = ({ page = 1, filter = "", group = "" }: LiveTvSearch = {}) =>
  `/live-tv${defaultStringifySearch({ group: group || undefined, page: page > 1 ? page : undefined, filter: filter || undefined })}`;
// Guide groups are display text without control characters, so this can't name one.
const allGroups = "\u0000";
/** Every Live TV channel, which Home's Live TV heading opens: the guide's channels with what's on now and next, a page at a time. */
export function LiveTvPage() {
  const { credentials } = useShell();
  const { connected, state } = useSessionGate();
  const search: Record<string, unknown> = useLocation().search;
  const navigate = useNavigate();
  const filter = typeof search.filter === "string" ? search.filter.slice(0, 100) : "";
  const [queryFilter] = useDebouncedValue(filter.trim(), { wait: 200 });
  const group = typeof search.group === "string" ? search.group.slice(0, 200) : "";
  const requested =
    typeof search.page === "number" && Number.isSafeInteger(search.page) && search.page > 0
      ? search.page
      : 1;
  // Now and next move on while the page is open.
  // Core accepts at most eight sources of 5,000 channels each.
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
  useEffect(() => {
    if (guide.data && !updating && requested > pages)
      void navigate({
        href: liveTvLocation({ page: pages, filter, group }),
        replace: true,
        resetScroll: false,
      });
  }, [guide.data, updating, requested, pages, filter, group, navigate]);
  const actions = useChannelActions();
  // No channels at all, unfiltered: nothing to choose or filter yet.
  const none = !!guide.data && !updating && !guide.error && !total && !filter && !group;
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
    <section data-page="Live TV" className="min-w-0 space-y-6">
      <PageHeader breadcrumb={<ContentBreadcrumb />} title="Live TV" />
      {!connected && (
        <p className="text-sm text-muted-foreground" role="status">
          {offline(state?.installationName)}
        </p>
      )}
      {/* The filters wait for the guide, so an empty one never offers a choice. */}
      {none ? (
        <NoPlaylists what="channels" settings="/settings/couch/sources/live-tv" />
      ) : (
        guide.data && (
          <FilterBar label="Live TV filters">
            <FilterSelect
              label="Group"
              value={group || allGroups}
              onChange={(value) => go({ page: 1, group: value === allGroups ? "" : value }, true)}
              options={[
                { value: allGroups, label: "All groups" },
                ...[...new Set([...(guide.data?.groups ?? []), ...(group ? [group] : [])])].map(
                  (name) => ({ value: name, label: name }),
                ),
              ]}
            />
            <FilterInput
              label="Filter channels"
              value={filter}
              maxLength={100}
              onChange={(filter) => go({ page: 1, filter }, true)}
            />
          </FilterBar>
        )
      )}
      <p id="live-tv-channels" tabIndex={-1} role="status" className="sr-only">
        {guide.data && !updating ? `${total} ${total === 1 ? "channel" : "channels"}` : ""}
      </p>
      {guide.error && (
        <Alert variant="destructive">
          <AlertDescription>Couldn't load Live TV. {searchError(guide.error)}</AlertDescription>
          <AlertAction>
            <Button variant="ghost" size="sm" onClick={() => void guide.refetch()}>
              {TRY_AGAIN}
            </Button>
          </AlertAction>
        </Alert>
      )}
      {guide.isLoading && <MediaRowsSkeleton compact shape="video" label="Loading channels…" />}
      {!!channels.length && (
        <MediaList
          aria-label="Live TV channels"
          aria-busy={updating}
          className="motion-safe:transition-opacity aria-busy:opacity-60"
        >
          {channels.map((channel, index) => {
            const { disabled, play, menu } = actions(channel);
            // A channel has no page, so its row keeps its "…".
            return (
              <MediaRow
                key={channel.id}
                compact
                shape="video"
                pageFirst={index === 0}
                source={`iptv:${channel.id}`}
                title={channel.name}
                artFit="contain"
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
          requested > 1 ? liveTvLocation({ page: requested - 1, filter, group }) : undefined
        }
        next={
          requested < pages ? liveTvLocation({ page: requested + 1, filter, group }) : undefined
        }
        disabled={!connected || guide.isFetching || updating}
        onSelectPage={(page) => go({ page })}
        onNavigate={(event, href) => {
          if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
            return;
          event.preventDefault();
          go({ page: Number(new URL(href, location.origin).searchParams.get("page") ?? 1) });
        }}
      />
      {!none &&
        guide.data &&
        !updating &&
        requested <= pages &&
        !guide.error &&
        !channels.length && (
          <Empty className="py-0">
            <EmptyHeader>
              <EmptyDescription>No channels match. Try another name or group.</EmptyDescription>
            </EmptyHeader>
            {(filter || group) && (
              <EmptyContent>
                <Button
                  variant="ghost"
                  onClick={() =>
                    void go({ page: 1, filter: "", group: "" }, true).then(() =>
                      document
                        .querySelector<HTMLInputElement>('input[aria-label="Filter channels"]')
                        ?.focus(),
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

function ChannelLogo({ channel }: { channel: GuideChannel }) {
  return <MediaArtwork thumbnail={useChannelLogo(channel)} title={channel.name} />;
}
