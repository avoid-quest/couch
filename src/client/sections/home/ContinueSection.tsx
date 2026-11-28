import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { Skeleton } from "@/components/ui/skeleton";
import { useItemLight, useRoomLead } from "@/components/AmbientLight";
import { SaveToggle } from "@/components/DetailHeader";
import { MediaArtwork } from "@/components/MediaArtwork";
import { MediaList, MediaRow } from "@/components/MediaRow";
import { PlayPill, usePlayDestination, usePlayOn } from "@/components/PlayOn";
import { ItemMenu, useItemMenu, type MenuAction } from "@/components/RowMenu";
import { useRelatedMenu } from "@/components/MediaContext";
import { ArtLevel, useLevel } from "@/components/Level";
import { headingMenu, headingTarget, ShelfHeading } from "@/components/Shelf";
import { historyShape, majorityShape } from "@/art-shape";
import { mediaCaption, metaLine } from "@/media-caption";
import { formatRuntime } from "@/time-format";
import { historyReference, useDetailAction, useForLaterToggle } from "@/sections/details/save";
import { isTvPresentation } from "@/session/presentation";
import type { PlayOn } from "../../../shared/protocol";
import type { HistoryItem } from "../../../shared/viewing";
import { BoardArt } from "./HomeBoard";
import { SectionOptions } from "./SectionOptions";

type Resume = (item: HistoryItem, options: { fromStart: boolean; on?: PlayOn }) => unknown;
type Props = {
  /** What to continue, in the order Home opened with: the first leads, the next few are listed beside it. */
  items: HistoryItem[];
  loading: boolean;
  resume: Resume;
  resumable: (item: HistoryItem) => boolean;
  menu: (item: HistoryItem) => MenuAction[];
  /** A quiet line after the heading (a refresh that failed). */
  note?: ReactNode;
};

// The programme an item belongs to ("Splendida Cornice"), not the list it came from ("Clip").
const programme = (item: Pick<HistoryItem, "collection" | "creator" | "title">) =>
  item.collection?.parent?.title ?? item.collection?.title ?? item.creator?.title;
const left = (item: HistoryItem) =>
  item.duration ? `${formatRuntime(Math.max(0, item.duration - item.position))} left` : undefined;
// The next items say which episode where the title is the series, and how much is left.
const rowCaption = (item: HistoryItem) => {
  const caption = mediaCaption(item);
  return { title: caption.title, meta: metaLine(caption.lead, left(item)) };
};

/**
 * Continue, Home's first section of your own: what you stopped last leads, large, with Resume and where it plays,
 * beside a short list of the next. It keeps the order Home opened with, so nothing takes the lead's place while you
 * look at it; with nothing to continue there is no section.
 */
export function ContinueSection({ items, loading, resume, resumable, menu, note }: Props) {
  const [lead, ...next] = items;
  if (!loading && !lead) return null;
  const rows = next.slice(0, 3);
  const shape = majorityShape(rows.map(historyShape));
  const list = rows.length > 0 && (
    <MediaList
      aria-label="Next to continue"
      className="border-t-0 [&>li:first-child]:pt-0 [&>li:last-child]:border-b-0"
    >
      {rows.map((item) => (
        <MediaRow
          key={item.mediaId}
          compact
          data-history-details={item.mediaId}
          className="[--row-art:6rem] @sm:[--row-art:8rem] @lg:[--row-art:9.5rem] tv:[--row-art:6.5rem]"
          related={{ collection: item.collection, creator: item.creator }}
          shape={shape}
          own={historyShape(item)}
          {...rowCaption(item)}
          source={item.url}
          art={
            <BoardArt
              thumbnail={item.thumbnail}
              title={item.title}
              progress={item.duration ? item.position / item.duration : undefined}
            />
          }
          primary={{
            label: "Resume",
            disabled: !resumable(item),
            onClick: () => resume(item, { fromStart: false }),
          }}
          menu={menu(item)}
        />
      ))}
    </MediaList>
  );
  return (
    <section
      aria-label="Continue"
      aria-busy={loading || undefined}
      className="@container grid min-w-0 gap-3"
    >
      <div {...headingMenu} className="flex items-center gap-4">
        <ShelfHeading
          title="Continue"
          href="/saved?tab=played"
          loading={loading}
          target={headingTarget}
        />
        {note}
        <SectionOptions id="continue" name="Continue" />
      </div>
      {!lead ? (
        <LeadSkeleton />
      ) : rows.length < 2 ? (
        // One item to continue next, or none: the lead's words and verbs stand beside its picture, with that item under
        // them, so no half of the section stands empty.
        <Lead
          item={lead}
          resume={resume}
          resumable={resumable(lead)}
          menu={menu(lead)}
          beside
          aside={list}
        />
      ) : (
        <div className="grid items-start gap-x-8 gap-y-4 @3xl:grid-cols-[minmax(0,min(56%,30rem))_minmax(0,1fr)] tv:grid-cols-[minmax(0,min(56%,20rem))_minmax(0,1fr)] tv:gap-x-6">
          <Lead item={lead} resume={resume} resumable={resumable(lead)} menu={menu(lead)} />
          {list}
        </div>
      )}
    </section>
  );
}

/** The lead's shape while what leads is read. */
export function LeadSkeleton() {
  return (
    <div aria-hidden="true" className="grid max-w-[30rem] gap-3 tv:max-w-[20rem]">
      <Skeleton className="aspect-video w-full rounded-md" />
      <Skeleton className="h-6 w-4/5" />
      <Skeleton className="h-control w-48" />
    </div>
  );
}

/**
 * Continue's lead: its whole picture, title and meta as one press that resumes it, then Resume with where it goes
 * (which opens Choose where it plays), Save and its "…", and what Resume ends there.
 */
function Lead({
  item,
  resume,
  resumable,
  menu,
  beside = false,
  aside,
}: {
  item: HistoryItem;
  resume: Resume;
  resumable: boolean;
  menu: MenuAction[];
  /** Its words, its verbs and `aside` (what to continue next) stand beside its picture, where the section is wide. */
  beside?: boolean;
  aside?: ReactNode;
}) {
  const { on } = usePlayOn();
  const destination = usePlayDestination();
  const save = useForLaterToggle(item.url, () => historyReference(item), useDetailAction());
  // The pill holds Resume and Play on, and the icon Save, so the "…" holds the rest, Play on… too. The TV has no Save or
  // "…" beside Resume: a held OK opens the menu, from the artwork, and Save is in it.
  const tv = isTvPresentation();
  const related = useRelatedMenu({ collection: item.collection, creator: item.creator });
  const options = useItemMenu([
    ...menu.filter((action) => tv || action.pressed === undefined),
    ...related,
  ]);
  const light = useItemLight(item.thumbnail);
  // With nothing playing, the lead lights the room a little (RoomLight.tsx).
  useRoomLead(item.thumbnail);
  const level = useLevel(item.url);
  const caption = mediaCaption(item);
  const meta = metaLine(caption.lead ?? programme(item), left(item));
  // What plays now is never Continue's (HomePage.tsx), so Resume makes it give way.
  const makesWay = destination.playing;
  const label = on(`Resume ${item.title}`);
  // Beside: one grid whose first column is the picture, down every row, and whose second holds the title and meta (the
  // press's own words), the verbs, what makes way, then `aside`; the press and its tile take the grid's tracks, and only
  // their picture and words take a pointer.
  const sub =
    beside &&
    "@3xl:col-span-2 @3xl:col-start-1 @3xl:row-span-4 @3xl:row-start-1 @3xl:grid @3xl:grid-cols-subgrid @3xl:grid-rows-subgrid @3xl:gap-x-8 tv:gap-x-6 @3xl:pointer-events-none";
  return (
    <div
      className={cn(
        "grid min-w-0 content-start gap-3",
        beside &&
          "@3xl:grid-cols-[minmax(0,min(56%,30rem))_minmax(0,1fr)] @3xl:grid-rows-[auto_auto_auto_1fr] @3xl:gap-x-8 tv:grid-cols-[minmax(0,min(56%,20rem))_minmax(0,1fr)] tv:gap-x-6",
      )}
    >
      <div
        data-tile
        {...options.item}
        onPointerEnter={light.onPointerEnter}
        onFocus={light.onFocus}
        className={cn("relative flex min-w-0", sub)}
      >
        <Button
          variant="ghost"
          data-media-tile
          data-page-first
          data-history-details={item.mediaId}
          {...options.target}
          aria-label={label}
          disabled={!resumable}
          onClick={() => resume(item, { fromStart: false })}
          className={cn(
            "h-auto w-full min-w-0 flex-col items-stretch justify-start gap-3 rounded-none border-0 p-0 text-left font-normal whitespace-normal text-foreground hover:bg-transparent active:bg-transparent",
            sub,
            beside && "@3xl:*:pointer-events-auto",
          )}
        >
          <span
            data-tile-art
            data-own={historyShape(item)}
            className={cn(
              "relative block aspect-video w-full overflow-hidden rounded-md bg-black",
              beside && "@3xl:row-span-4 @3xl:self-start",
            )}
          >
            <MediaArtwork
              priority
              named
              thumbnail={item.thumbnail}
              title={item.title}
              className="size-full object-contain"
            />
            {item.duration ? (
              <span aria-hidden="true" className="absolute inset-x-0 bottom-0 h-1 bg-black/45">
                <span
                  className="block h-full bg-white"
                  style={{ width: `${Math.min(1, item.position / item.duration) * 100}%` }}
                />
              </span>
            ) : null}
            <ArtLevel level={level} className="size-10 text-lg" />
          </span>
          <span className={cn("grid content-start gap-1", beside && "@3xl:col-start-2")}>
            <span className="font-heading text-title font-semibold text-balance wrap-anywhere">
              {caption.title}
            </span>
            {meta && (
              <span data-tile-meta className="text-meta text-muted-foreground wrap-anywhere">
                {meta}
              </span>
            )}
          </span>
        </Button>
        {tv && (
          <span className="pointer-events-none absolute inset-x-0 top-0 aspect-video">
            <ItemMenu hidden menu={options} title={item.title} />
          </span>
        )}
      </div>
      <div
        data-nav-row
        className={cn(
          "flex min-w-0 flex-wrap items-center gap-1.5",
          beside && "@3xl:col-start-2 @3xl:row-start-2",
        )}
      >
        <PlayPill
          label="Resume"
          aria-label={label}
          title={item.title}
          thumbnail={item.thumbnail}
          verb={item.position > 0 ? "Resume" : undefined}
          disabled={!resumable}
          onClick={() => resume(item, { fromStart: false })}
          playOn={(on) => resume(item, { fromStart: false, on })}
          playOnDisabled={!item.playable}
        />
        {!tv && item.url && (
          <SaveToggle size="icon" saved={save.saved} disabled={save.disabled} onClick={save.run} />
        )}
        {!tv && <ItemMenu menu={options} title={item.title} />}
      </div>
      {makesWay && (
        <p
          className={cn(
            "-mt-1 text-meta text-muted-foreground",
            beside && "@3xl:col-start-2 @3xl:row-start-3",
          )}
        >
          {makesWay.collection?.parent?.title ?? makesWay.collection?.title ?? makesWay.title} makes
          way for it there.
        </p>
      )}
      {aside && (
        <div className={cn("min-w-0 pt-3", beside && "@3xl:col-start-2 @3xl:row-start-4")}>
          {aside}
        </div>
      )}
    </div>
  );
}
