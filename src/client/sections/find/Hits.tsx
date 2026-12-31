import { DidntLoad } from "@/components/Problem";
import { playbackStatus } from "@/playback-status";
import { useOptionalSessionGate } from "@/session/session-context";
import { memo } from "react";
import { Button } from "@avoid.quest/ui";
import { MediaList, MediaRow } from "@/components/MediaRow";
import { type SearchHit, type SearchResultSummary } from "./SearchOnlineResults";
import { MediaTile } from "@/components/MediaTile";
import { useChannelLogo } from "@/sections/home/live-tv-channels";
import type { GuideChannel } from "../../../shared/iptv";
import { majorityShape, type ArtShape } from "@/art-shape";
import { episodeRow, metaLine, withoutUrls } from "@/media-caption";
import { MediaArtwork } from "@/components/MediaArtwork";
import { RadioSlot } from "@/components/RadioSchedule";
import { DurationBar } from "@/components/DurationBar";
import { formatDuration } from "@/time-format";
import { hitContext, hitMeta, hitSources, names, shapeOf } from "./search-hits";

/** A hit's picture; a Live TV channel's is its logo. */
export function HitArt({ hit, ...props }: { hit: SearchHit; className?: string }) {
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
const ChannelLogo = ({ channel, ...props }: { channel: GuideChannel; className?: string }) => (
  <MediaArtwork thumbnail={useChannelLogo(channel)} title={channel.name} {...props} />
);

type Entry = [source: string, summary: SearchResultSummary];

/** Where a hit leads: its source's home, its creator, series or season, its station. */
export const hitRelated = (
  hit: SearchHit,
  showSource = true,
  onPage?: { context: boolean; creator: boolean },
) => ({
  radio: hit.radio?.title !== hit.title ? hit.radio : undefined,
  source: showSource ? hit.source : undefined,
  collection: onPage?.context ? undefined : hit.context,
  creator: onPage?.creator ? undefined : hit.creator,
});

/** A hit as a tile: its press does its main verb (Play for a station or a live stream, else Open), the rest in its menu. */
export function HitTile({
  hit,
  shape,
  showCollection = true,
  showSource = true,
  meta,
  natural,
  pageFirst,
  className,
}: {
  hit: SearchHit;
  shape: ArtShape;
  /** In place of the usual line. */
  meta?: string;
  showCollection?: boolean;
  /** A source's own shelf doesn't repeat its name. */
  showSource?: boolean;
  /** Home's shelves size the frame to the picture itself. */
  natural?: boolean;
  pageFirst: boolean;
  className?: string;
}) {
  const play =
    hit.live &&
    hit.actions.find((action) => action.label === "Play" && !action.disabled && action.run);
  const primary = play
    ? { label: play.label, run: play.run!, disabled: play.disabled }
    : hit.primary;
  return (
    <MediaTile
      related={hitRelated(hit)}
      className={className}
      data-hit-id={hit.id}
      data-page-first={pageFirst || undefined}
      natural={natural}
      shape={shape}
      own={shapeOf(hit)}
      title={hit.title}
      meta={meta ?? metaLine(hitMeta(hit, showCollection), showSource && hit.source)}
      thumbnail={hit.thumbnail}
      images={hit.images}
      source={hitSources(hit)}
      aria-label={`${primary.label} ${hit.title}`}
      disabled={primary.disabled}
      href={!play ? hit.primary.href : undefined}
      onClick={() => primary.run()}
      menu={[
        ...(play && hit.primary.label !== "Play" ? [hit.primary] : []),
        ...hit.actions.filter(({ label }) => label.startsWith("Play") || label !== primary.label),
      ]}
    />
  );
}

/**
 * Search hits as divided rows; collection and station pages use the compact layout. An album's tracks (`numberOf`, a
 * track's place in the whole album, filtered or not) are a tracklist: number, title and time, with nothing the page
 * already says. `pageLinks` are what the page itself shows (its address, its creator, its trail): a row doesn't
 * repeat them.
 */
export const HitList = memo(function HitList({
  hits,
  label,
  compact = false,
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
  compact?: boolean;
  currentId?: string;
  pageFirst?: boolean;
  showSource?: boolean;
  numberOf?: (hit: SearchHit) => number;
  pageLinks?: readonly (string | undefined)[];
  /** In place of the usual line. */
  meta?: (hit: SearchHit) => string;
  className?: string;
}) {
  const session = useOptionalSessionGate();
  if (!hits.length) return null;
  // The list takes its majority shape; a word every row shares ("Programme") says nothing, so it goes.
  const shape = majorityShape(hits.map(shapeOf), compact ? "square" : "video");
  const sameKind =
    hits.length > 1 &&
    hits.every((hit) => hit.collection && hit.collection === hits[0]!.collection);
  const onPage = (url?: string) => !!url && pageLinks.includes(url);
  return (
    <div className="min-w-0">
      <MediaList aria-label={label} className={className}>
        {hits.map((hit, index) => {
          // A live hit's press plays it while Play is enabled; otherwise it keeps its Open destination.
          const play =
            hit.live &&
            hit.actions.find((action) => action.label === "Play" && !action.disabled && action.run);
          const track = !!numberOf;
          // An episode in its series' own list goes by its name, "S1 E1" leading its meta, even as the list's one row.
          const episode = !showSource ? episodeRow(hit.title) : { title: hit.title };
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
              compact={compact}
              pageFirst={pageFirst && index === 0}
              data-hit-id={hit.id}
              source={hitSources(hit)}
              title={episode.title}
              number={numberOf?.(hit)}
              meta={
                meta?.(hit) ??
                (track
                  ? !hit.live && hit.duration != null
                    ? formatDuration(hit.duration)
                    : undefined
                  : compact
                    ? metaLine(episode.lead, hitMeta(hit, !sameKind), showSource && hit.source)
                    : metaLine(
                        hitContext(hit),
                        !sameKind && hit.collection,
                        showSource && hit.source,
                      ))
              }
              description={!compact ? withoutUrls(hit.description) || undefined : undefined}
              shape={shape}
              own={shapeOf(hit)}
              artFit={hit.channel && "contain"}
              art={track ? undefined : <HitArt hit={hit} />}
              primary={
                play
                  ? { label: play.label, onClick: play.run!, disabled: play.disabled }
                  : {
                      label: hit.primary.label,
                      onClick: hit.primary.run,
                      disabled: hit.primary.disabled,
                      href: hit.primary.href,
                    }
              }
              // A press that plays keeps the hit's own destination (a station's page) in the menu as Open.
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
                  className="w-full text-meta break-words text-muted-foreground"
                />
              )}
              {hit.id === currentId && (
                <span className="text-sm font-medium">
                  {session
                    ? playbackStatus(session.state, session.connected).label
                    : "Current item"}
                </span>
              )}
              {!compact && !hit.collection && (
                <DurationBar duration={hit.duration} position={hit.position} live={hit.live} />
              )}
            </MediaRow>
          );
        })}
      </MediaList>
    </div>
  );
});

const silent = "It didn't answer.";

/** A page whose one source failed says so in its place, with its reason and Try again; then source notes. */
export function SourceProblems({ summaries }: { summaries: Entry[] }) {
  const failed = summaries.filter(([, summary]) => summary.error);
  const notes = summaries.filter(
    ([, summary]) => summary.warning && summary.warning !== summary.errorMessage,
  );
  const messages = [...new Set(failed.map(([, summary]) => summary.errorMessage || silent))];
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
                  .map(([source, summary]) => `${source}: ${summary.errorMessage || silent}`)
                  .join(" ")
          }
          onRetry={() => failed.forEach(([, summary]) => summary.retry?.())}
        />
      )}
      {notes.length > 0 && (
        <ul className="grid gap-1 text-body text-muted-foreground">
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

/**
 * Sources that didn't answer, where others did or the page is something else (Search, a Details page's neighbours): one
 * muted line at the end with one Try again, then a muted line per source note. Their reasons wait on the source's own page.
 */
export function SourcesUnanswered({ summaries }: { summaries: Entry[] }) {
  const failed = summaries.filter(([, summary]) => summary.error);
  const notes = summaries.filter(
    ([, summary]) => summary.warning && summary.warning !== summary.errorMessage,
  );
  if (!failed.length && !notes.length) return null;
  return (
    <div data-source-problems className="grid gap-1 text-sm wrap-anywhere text-muted-foreground">
      {failed.length > 0 && (
        <p>
          {names(failed.map(([source]) => source))} didn't answer.{" "}
          <Button
            variant="link"
            className="h-auto p-0 align-baseline text-foreground touch:min-h-0"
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
