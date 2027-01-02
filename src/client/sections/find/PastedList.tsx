import { Button, Skeleton } from "@avoid.quest/ui";
import { useRef } from "react";

import { BigTitle } from "@/components/BigPicture";
import { verbRow } from "@/components/DetailHeader";
import { MediaTilesSkeleton } from "@/components/LoadingMedia";
import { PlayButton } from "@/components/PlayButton";
import { Shelf } from "@/components/Shelf";
import { collectionLocation, useDetailNavigation } from "@/detail-navigation";
import { usePageLight } from "@/light";
import { metaLine } from "@/media-caption";
import {
  linkAction,
  linkWays,
  listLabel,
  listLimit,
  listUnit,
  useListCommand,
  usePastedList,
  type LinkVerb,
} from "@/pasted-link";

import type { PlayOutput } from "../../../shared/play-on";
import {
  linkTarget,
  providerNames,
  type VideoQuality,
} from "../../../shared/providers";
import { BestMatchSkeleton } from "./BestMatch";
import { HitList, HitTile, SourcesUnanswered } from "./Hits";
import { pressPlays } from "./search-hits";
import { useSourceList } from "./SearchOnlineResults";
import type { Props } from "./SearchPanel";
import { useFirstVerb } from "./useFirstVerb";
import { usePress } from "./usePress";

function ListSkeleton() {
  return (
    <div
      // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- An output holds words, and these are blocks.
      role="status"
      aria-label="Loading this list…"
      data-loading="search"
      className="space-y-8"
    >
      <BestMatchSkeleton />
      <div aria-hidden="true" className="grid gap-3">
        <div className="flex min-h-11 items-center">
          <Skeleton className="h-6 w-40" />
        </div>
        <ol className="-m-1 flex gap-4 overflow-hidden p-1 pb-3">
          <MediaTilesSkeleton shape="square" />
        </ol>
      </div>
    </div>
  );
}

export function PastedList({
  url,
  target,
  quality,
  onDone,
  ...props
}: Props & {
  url: string;
  target: NonNullable<ReturnType<typeof linkTarget>>;
  quality: VideoQuality;
  onDone: () => void;
}) {
  const credentials = props.origin && props.token ? props : null;
  const list = usePastedList(credentials, url, target);
  const { summary } = useSourceList({
    provider: target.provider,
    url,
    isPaged: true,
    quality,
    onQueued: onDone,
  });
  const navigation = useDetailNavigation();
  const page = summary.page;
  const hits = (summary.hits ?? []).map(pressPlays);
  usePageLight(page?.thumbnail ?? hits[0]?.thumbnail);
  const title = list.title ?? page?.title ?? new URL(url).hostname;
  const shows =
    target.provider === "archives"
      ? [...new Set(hits.map((hit) => hit.creator?.url))].map((show) => ({
          show: hits.find((hit) => hit.creator?.url === show)?.creator,
          hits: hits.filter((hit) => hit.creator?.url === show),
        }))
      : [];
  const meta = metaLine(
    page?.subtitle,
    list.count !== undefined && listUnit(target.provider, list.count)
  );
  const listCommand = useListCommand(props.onCommand);
  const { pending, press } = usePress(props, onDone);
  const send = (verb: LinkVerb, on?: PlayOutput[]) => {
    if (props.onCommand)
      void press(() =>
        listCommand(linkAction(url, target, verb, quality, list, on), list)
      );
  };
  const disabled = !props.connected || pending || !props.onCommand;
  const limit = listLimit(list.count);
  const root = useRef<HTMLElement>(null);
  useFirstVerb(root, !disabled && props.canPlay, url);
  return (
    <section ref={root} aria-label={title} className="space-y-8">
      <div className="grid gap-4">
        <BigTitle title={title} />
        {meta && (
          <p className="text-meta text-muted-foreground tabular-nums">{meta}</p>
        )}
        <div data-nav-row className={verbRow}>
          <PlayButton
            pageFirst
            title={title}
            label={listLabel("Play all", list.count)}
            disabled={disabled || !props.canPlay}
            onPlay={() => send("play")}
            actions={linkWays(target, send, {
              disabled,
              canPlay: props.canPlay,
              whole: true,
            })}
          />
          <Button
            variant="ghost"
            onClick={() =>
              navigation.open(
                collectionLocation({ provider: target.provider, url })
              )
            }
          >
            Open
          </Button>
        </div>
        {limit && (
          <p className="text-meta text-muted-foreground">
            Up next holds 500: Play all keeps the {limit}.
          </p>
        )}
      </div>
      {summary.loading && <ListSkeleton />}
      {shows.length > 1
        ? shows.map(({ show, hits: episodes }) => (
            <Shelf
              key={show?.url ?? ""}
              title={show?.title ?? title}
              href={
                show &&
                collectionLocation({ provider: target.provider, url: show.url })
              }
            >
              {episodes.map((hit) => (
                <HitTile
                  key={hit.id}
                  hit={hit}
                  showSource={false}
                  pageFirst={false}
                />
              ))}
            </Shelf>
          ))
        : hits.length > 0 && (
            <HitList hits={hits} label={title} showSource={false} />
          )}
      <SourcesUnanswered
        summaries={[[providerNames[target.provider], summary]]}
      />
    </section>
  );
}
