import { Button, ButtonLink } from "@avoid.quest/ui";
import {
  matchQuery,
  notifyManager,
  type QueryCacheNotifyEvent,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import {
  memo,
  type HTMLAttributes,
  useCallback,
  useSyncExternalStore,
} from "react";

import { iptvGuideQuery, iptvSourcesQuery } from "@/api/iptv";
import { providerFavoritesQuery } from "@/api/providers";
import { providerItemShape } from "@/art-shape";
import { MediaTile } from "@/components/MediaTile";
import { usePlayOn } from "@/components/PlayOn";
import { DidntLoad } from "@/components/Problem";
import type { MenuAction } from "@/components/RowMenu";
import { Shelf, ShelfHeading } from "@/components/Shelf";
import {
  collectionLocation,
  detailHref,
  plainClick,
  useDetailNavigation,
} from "@/detail-navigation";
import { cn } from "@/lib/utils";
import { metaLine } from "@/media-caption";
import { browserActions } from "@/original-page";
import { useShell } from "@/sections/shell/shell-context";
import { useSessionGate } from "@/session/session-context";

import type { GuideRow } from "../../../shared/iptv";
import {
  pageSection,
  providerNames,
  type ProviderId,
  type ProviderItem,
} from "../../../shared/providers";
import { homeRowLabels, useHomeVerb } from "./home-rows";
import {
  channelMeta,
  useChannelActions,
  useChannelLogo,
} from "./live-tv-channels";
import { RowPlace } from "./RowPlace";

export const shelfLength = 12;
export const sourceHomes = [
  "twitch",
  "streamingcommunity",
  "raiplay",
  "movies123",
  "animesaturn",
  "animeunity",
] as const satisfies readonly ProviderId[];
const searches: ProviderId[] = ["youtube", "bandcamp", "soundcloud"];

function ChannelTile({
  channel,
  disabled,
  play,
  menu,
  first,
}: {
  first: boolean;
  channel: GuideRow;
  disabled: boolean;
  play: () => void;
  menu: MenuAction[];
}) {
  const { on } = usePlayOn();
  return (
    <MediaTile
      data-page-first={first || undefined}
      shape="video"
      title={channel.name}
      meta={channelMeta(channel) || undefined}
      thumbnail={useChannelLogo(channel)}
      source={`iptv:${channel.id}`}
      aria-label={on(`Play ${channel.name}`)}
      disabled={disabled}
      onClick={play}
      menu={menu}
    />
  );
}

export function DidntLoadShelf({
  title,
  error,
  onRetry,
}: {
  title: string;
  error: unknown;
  onRetry: () => unknown;
}) {
  return (
    <section aria-label={title} className="grid min-w-0">
      <ShelfHeading title={title} />
      <DidntLoad
        first
        title={`${title} didn't load`}
        error={error}
        onRetry={onRetry}
      />
    </section>
  );
}

export const LiveTvRow = memo(function LiveTvRow() {
  const { credentials } = useShell();
  const { connected } = useSessionGate();
  const title = homeRowLabels["live-tv"];
  const lists = useQuery({
    ...iptvSourcesQuery(credentials),
    enabled: connected,
    select: ({ sources }) => sources.some((source) => source.channelCount),
  });
  const guide = useQuery({
    ...iptvGuideQuery(credentials, { offset: 0, group: "", q: "" }),
    enabled: connected && !!lists.data,
    refetchInterval: 60_000,
  });
  const actions = useChannelActions();
  const failed = [guide, lists].find((query) => query.error);
  if (failed && failed.data === undefined)
    return (
      <DidntLoadShelf
        title={title}
        error={failed.error}
        onRetry={failed.refetch}
      />
    );
  const channels = guide.data?.channels.slice(0, shelfLength) ?? [];
  return (
    <RowPlace
      id="live-tv"
      title={title}
      shape="video"
      loading={lists.isPending || (!!lists.data && guide.isPending)}
      error={failed?.error}
      onRetry={failed?.refetch}
    >
      {!!channels.length && (
        <Shelf title={title} href="/live-tv">
          {channels.map((channel, index) => (
            <ChannelTile
              key={channel.id}
              first={index === 0}
              channel={channel}
              {...actions(channel)}
            />
          ))}
        </Shelf>
      )}
    </RowPlace>
  );
});

export const isLiveNow = (item: ProviderItem) =>
  !!item.live && !pageSection(item);

export const SavedSourceRow = memo(function SavedSourceRow({
  provider,
  saysWhatFailed,
}: {
  provider: (typeof sourceHomes)[number];
  saysWhatFailed: boolean;
}) {
  const { credentials, openProvider } = useShell();
  const { connected } = useSessionGate();
  const homeVerb = useHomeVerb();
  const favorites = useQuery({
    ...providerFavoritesQuery(credentials),
    enabled: connected,
    select: (saved) =>
      saved.favorites.filter(
        (item) => item.provider === provider && isLiveNow(item)
      ),
  });
  const name = providerNames[provider];
  const items = favorites.data ?? [];
  if (favorites.error && !favorites.data)
    return (
      saysWhatFailed && (
        <DidntLoadShelf
          title="Saved channels"
          error={favorites.error}
          onRetry={favorites.refetch}
        />
      )
    );
  const shape = (item: ProviderItem) => providerItemShape(name, item);
  return (
    <RowPlace
      id={provider}
      title={name}
      loading={favorites.isPending}
      error={saysWhatFailed && favorites.error}
      onRetry={favorites.refetch}
    >
      {!!items.length && (
        <Shelf title={name} href={collectionLocation({ provider, url: "" })}>
          {items.map((item, index) => (
            <MediaTile
              key={item.id}
              data-page-first={index === 0 || undefined}
              shape={shape(item)}
              title={item.title}
              meta={metaLine(item.subtitle)}
              thumbnail={item.thumbnail}
              images={item.images}
              source={item.url}
              aria-label={`Open ${item.title}`}
              menu={[...homeVerb(item), ...browserActions(item.url)]}
              href={collectionLocation(item)}
              onClick={() => openProvider(item)}
            />
          ))}
        </Shelf>
      )}
    </RowPlace>
  );
});

function affectsFailingSources(event: QueryCacheNotifyEvent): boolean {
  const isOf = (kind: string) =>
    matchQuery({ queryKey: ["search", kind] }, event.query);
  if (!isOf("provider-page") && !isOf("providers")) return false;
  if (event.type === "removed") return true;
  if (event.type === "added") {
    return (
      event.query.state.dataUpdatedAt > 0 ||
      event.query.state.errorUpdatedAt > 0
    );
  }
  if (event.type === "updated") {
    const action = event.action.type;
    return action === "success" || action === "error" || action === "setState";
  }
  return false;
}

function useFailingSources() {
  const client = useQueryClient();
  const read = useCallback(() => {
    const latest = new Map<string, { at: number; failed: boolean }>();
    for (const query of client.getQueryCache().getAll()) {
      const [root, kind, provider] = query.queryKey;
      if (
        root !== "search" ||
        (kind !== "provider-page" && kind !== "providers") ||
        typeof provider !== "string"
      )
        continue;
      const { dataUpdatedAt, errorUpdatedAt, status } = query.state;
      const at = Math.max(dataUpdatedAt, errorUpdatedAt);
      if (at && at >= (latest.get(provider)?.at ?? 0))
        latest.set(provider, { at, failed: status === "error" });
    }
    return [...latest]
      .filter(([, answer]) => answer.failed)
      .map(([provider]) => provider)
      .toSorted()
      .join(" ");
  }, [client]);
  const subscribe = useCallback(
    (listener: () => void) => {
      const batched = notifyManager.batchCalls(listener);
      return client.getQueryCache().subscribe((event) => {
        if (affectsFailingSources(event)) batched();
      });
    },
    [client]
  );
  const failing = useSyncExternalStore(subscribe, read, read);
  return (provider: ProviderId) => failing.split(" ").includes(provider);
}

function SourceChip({
  title,
  failing,
  href,
  onClick,
  ...props
}: {
  title: string;
  failing: boolean;
  href?: string;
  onClick: () => void;
} & Omit<HTMLAttributes<HTMLElement>, "title" | "onClick" | "children">) {
  const body = (
    <>
      <span className={cn(failing && "text-muted-foreground")}>{title}</span>
      {failing && (
        <span className="text-muted-foreground font-normal">
          Couldn&apos;t load
        </span>
      )}
    </>
  );
  const label =
    props["aria-label"] && failing
      ? `${props["aria-label"]}, couldn't load`
      : props["aria-label"];
  const press = {
    variant: "secondary",
    ...props,
    "aria-label": label,
  } as const;
  return (
    <li className="relative flex max-w-full min-w-0">
      {href ? (
        <ButtonLink
          {...press}
          href={detailHref(href)}
          onClick={plainClick(onClick)}
        >
          {body}
        </ButtonLink>
      ) : (
        <Button {...press} onClick={onClick}>
          {body}
        </Button>
      )}
    </li>
  );
}

export function SourcesLine() {
  const { scopeSearch } = useShell();
  const details = useDetailNavigation();
  const failing = useFailingSources();
  return (
    <section aria-label="Sources" className="grid min-w-0">
      <ShelfHeading title="Sources" />
      <ul
        data-nav-row
        aria-label="Sources"
        className="-mx-(--gutter) flex [scrollbar-width:none] gap-2 overflow-x-auto px-(--gutter) py-1 [&>li]:shrink-0"
      >
        {sourceHomes.map((provider, index) => (
          <SourceChip
            data-page-first={index === 0 || undefined}
            key={provider}
            title={providerNames[provider]}
            failing={failing(provider)}
            aria-label={`Open ${providerNames[provider]}`}
            href={collectionLocation({ provider, url: "" })}
            onClick={() =>
              details.open(collectionLocation({ provider, url: "" }))
            }
          />
        ))}
        {searches.map((provider) => (
          <SourceChip
            key={provider}
            title={providerNames[provider]}
            failing={failing(provider)}
            aria-label={`Search ${providerNames[provider]}`}
            onClick={() => scopeSearch(providerNames[provider])}
          />
        ))}
      </ul>
    </section>
  );
}
