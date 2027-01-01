import { Button, formatMediaDuration } from "@avoid.quest/ui";
import { Predicate } from "effect";
import { memo } from "react";

import { MediaArtwork } from "@/components/MediaArtwork";
import { MediaList, MediaRow } from "@/components/MediaRow";
import { MediaTile } from "@/components/MediaTile";
import { DidntLoad } from "@/components/Problem";
import { RadioSlot } from "@/components/RadioSchedule";
import { episodeRow, metaLine } from "@/media-caption";
import { playbackStatus } from "@/playback-status";
import { useChannelLogo } from "@/sections/home/live-tv-channels";
import { useOptionalSessionGate } from "@/session/session-context";

import type { GuideChannel } from "../../../shared/iptv";
import { hitMeta, hitSources, names, shapeOf } from "./search-hits";
import {
  type SearchHit,
  type SearchResultSummary,
} from "./SearchOnlineResults";

export function HitArt({
  hit,
  ...props
}: {
  hit: SearchHit;
  className?: string;
}) {
  if (hit.channel) return <ChannelLogo channel={hit.channel} {...props} />;
  return (
    <MediaArtwork
      thumbnail={hit.thumbnail}
      images={hit.images}
      title={hit.title}
      collection={!!hit.collection && hit.collection !== "Album"}
      sign={hit.sign}
      {...props}
    />
  );
}
const ChannelLogo = ({
  channel,
  ...props
}: {
  channel: GuideChannel;
  className?: string;
}) => (
  <MediaArtwork
    whole
    thumbnail={useChannelLogo(channel)}
    title={channel.name}
    {...props}
  />
);

export const coverOf = (hit: SearchHit) => ({
  shape: shapeOf(hit),
  thumbnail: hit.thumbnail,
  images: hit.images,
});

type Entry = [source: string, summary: SearchResultSummary];

export const hitRelated = (
  hit: SearchHit,
  showSource = true,
  onPage?: { context: boolean; creator: boolean }
) => ({
  radio: hit.radio?.title !== hit.title ? hit.radio : undefined,
  source: showSource ? hit.source : undefined,
  collection: onPage?.context ? undefined : hit.context,
  creator: onPage?.creator ? undefined : hit.creator,
});

export function HitTile({
  hit,
  showCollection = true,
  showSource = true,
  meta,
  after,
  pageFirst,
}: {
  hit: SearchHit;
  after?: string;
  meta?: string;
  showCollection?: boolean;
  showSource?: boolean;
  pageFirst: boolean;
}) {
  const play =
    hit.live &&
    hit.actions.find(
      (action) => action.label === "Play" && !action.disabled && action.run
    );
  const primary = play
    ? { label: play.label, run: play.run!, disabled: play.disabled }
    : hit.primary;
  return (
    <MediaTile
      data-hit-id={hit.id}
      data-page-first={pageFirst || undefined}
      shape={shapeOf(hit)}
      logo={hit.logo}
      title={hit.title}
      after={after}
      meta={
        meta ?? metaLine(hitMeta(hit, showCollection), showSource && hit.source)
      }
      thumbnail={hit.thumbnail}
      images={hit.images}
      source={hitSources(hit)}
      aria-label={`${primary.label} ${hit.title}`}
      disabled={primary.disabled}
      href={!play ? hit.primary.href : undefined}
      onClick={() => primary.run()}
      menu={[
        ...(play && hit.primary.label !== "Play" ? [hit.primary] : []),
        ...hit.actions.filter(
          ({ label }) => label.startsWith("Play") || label !== primary.label
        ),
      ]}
    />
  );
}

export const HitList = memo(function HitList({
  hits,
  label,
  currentId,
  pageFirst = false,
  showSource = true,
  numberOf,
  pageLinks = [],
  meta,
  className,
}: {
  hits: SearchHit[];
  label: string;
  currentId?: string;
  pageFirst?: boolean;
  showSource?: boolean;
  numberOf?: (hit: SearchHit) => number;
  pageLinks?: readonly (string | undefined)[];
  meta?: (hit: SearchHit) => string;
  className?: string;
}) {
  const session = useOptionalSessionGate();
  if (!hits.length) return null;
  const sameKind =
    hits.length > 1 &&
    hits.every(
      (hit) => hit.collection && hit.collection === hits[0]!.collection
    );
  const onPage = (url?: string) => !!url && pageLinks.includes(url);
  return (
    <div className="min-w-0">
      <MediaList aria-label={label} className={className}>
        {hits.map((hit, index) => {
          const play =
            hit.live &&
            hit.actions.find(
              (action) =>
                action.label === "Play" && !action.disabled && action.run
            );
          const track = !!numberOf;
          const episode = !showSource
            ? episodeRow(hit.title)
            : { title: hit.title };
          return (
            <MediaRow
              related={
                track
                  ? undefined
                  : hitRelated(hit, showSource, {
                      context: onPage(hit.context?.url),
                      creator: onPage(hit.creator?.url),
                    })
              }
              key={hit.id}
              pageFirst={pageFirst && index === 0}
              data-hit-id={hit.id}
              source={hitSources(hit)}
              title={episode.title}
              number={numberOf?.(hit)}
              value={
                track && !hit.live && Predicate.isNotNullish(hit.duration)
                  ? formatMediaDuration(hit.duration)
                  : undefined
              }
              meta={
                meta?.(hit) ??
                (track
                  ? undefined
                  : metaLine(
                      episode.lead,
                      hitMeta(hit, !sameKind),
                      showSource && hit.source
                    ))
              }
              logo={!!hit.channel || hit.logo}
              art={track ? undefined : <HitArt hit={hit} />}
              cover={coverOf(hit)}
              primary={
                play
                  ? {
                      label: play.label,
                      onClick: play.run!,
                      disabled: play.disabled,
                    }
                  : {
                      label: hit.primary.label,
                      onClick: hit.primary.run,
                      disabled: hit.primary.disabled,
                      href: hit.primary.href,
                    }
              }
              menu={[
                ...(play && hit.primary.label !== "Play"
                  ? [
                      {
                        label: hit.primary.label,
                        disabled: hit.primary.disabled,
                        run: hit.primary.run,
                      },
                    ]
                  : []),
                ...hit.actions,
              ]}
            >
              {hit.radio?.next && (
                <RadioSlot
                  show={hit.radio.next}
                  className="text-meta text-muted-foreground w-full break-words"
                />
              )}
              {hit.id === currentId && (
                <span className="text-sm font-medium">
                  {session
                    ? playbackStatus(session.state, session.connected).label
                    : "Current item"}
                </span>
              )}
            </MediaRow>
          );
        })}
      </MediaList>
    </div>
  );
});

const silent = "It didn't answer.";

export function SourceProblems({ summaries }: { summaries: Entry[] }) {
  const failed = summaries.filter(([, summary]) => summary.error);
  const notes = summaries.filter(
    ([, summary]) => summary.warning && summary.warning !== summary.errorMessage
  );
  const messages = [
    ...new Set(failed.map(([, summary]) => summary.errorMessage || silent)),
  ];
  return (
    <>
      {failed.length > 0 && (
        <DidntLoad
          first
          title={`${names(failed.map(([source]) => source))} didn't load`}
          error={
            messages.length === 1
              ? messages[0]
              : failed
                  .map(
                    ([source, summary]) =>
                      `${source}: ${summary.errorMessage || silent}`
                  )
                  .join(" ")
          }
          onRetry={() => failed.forEach(([, summary]) => summary.retry?.())}
        />
      )}
      {notes.length > 0 && (
        <ul className="text-body text-muted-foreground grid gap-1">
          {notes.map(([source, summary]) => (
            <li key={source}>
              {source}: {summary.warning}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

export function SourcesUnanswered({ summaries }: { summaries: Entry[] }) {
  const failed = summaries.filter(([, summary]) => summary.error);
  const notes = summaries.filter(
    ([, summary]) => summary.warning && summary.warning !== summary.errorMessage
  );
  if (!failed.length && !notes.length) return null;
  return (
    <div
      data-source-problems
      className="text-muted-foreground grid gap-1 text-sm wrap-anywhere"
    >
      {failed.length > 0 && (
        <p>
          {names(failed.map(([source]) => source))} didn't answer.{" "}
          <Button
            variant="link"
            className="text-foreground touch:min-h-0 h-auto p-0 align-baseline"
            onClick={() => failed.forEach(([, summary]) => summary.retry?.())}
          >
            Try again
          </Button>
        </p>
      )}
      {notes.map(([source, summary]) => (
        <p key={source}>
          {source}: {summary.warning}
        </p>
      ))}
    </div>
  );
}
