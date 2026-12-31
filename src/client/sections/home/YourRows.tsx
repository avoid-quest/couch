import { memo, useCallback } from "react";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { X } from "lucide-react";
import { Button } from "@avoid.quest/ui";
import { historyQuery } from "@/api/progress";
import { historyShape, type ArtShape } from "@/art-shape";
import { ProgressLine, useDurationClock } from "@/components/DurationBar";
import { MediaArtwork } from "@/components/MediaArtwork";
import { MediaRow } from "@/components/MediaRow";
import { MediaTile } from "@/components/MediaTile";
import { PlayButton } from "@/components/PlayButton";
import { waysOf } from "@/components/PlayOn";
import type { MenuAction } from "@/components/RowMenu";
import { Shelf } from "@/components/Shelf";
import { itemLocation } from "@/detail-navigation";
import { historyCaption, mediaCaption, metaLine } from "@/media-caption";
import { factsOf, isOnHome, type Kept } from "@/sections/saved/kept";
import { useKeptActions } from "@/sections/saved/kept-actions";
import { useSaved } from "@/sections/saved/useKept";
import { useShell } from "@/sections/shell/shell-context";
import { useSessionGate } from "@/session/session-context";
import { formatSeen } from "@/time-format";
import type { HistoryItem } from "../../../shared/viewing";
import { continueCaption, howFar, resumeVerb, timeLeft, type useContinue } from "./continue";
import { homeRowLabels, useKeptOrder } from "./home-rows";
import { DidntLoadShelf, shelfLength } from "./HomeSources";
import { useHistoryActions } from "./item-menus";
import { besideLead, besideRow, Lead } from "./Lead";
import { RowPlace } from "./RowPlace";

// A list takes its items' majority shape; an item of another shape is contained in that frame.
const shelfShape = (shapes: ArtShape[]) =>
  shapes.every((shape) => shape === shapes[0]) ? (shapes[0] ?? "video") : "square";

/** What was left halfway: as Home's lead the latest one large, with Play and Remove, and the next beside it. */
export const ContinueRow = memo(function ContinueRow({
  items,
  isPending,
  error,
  isKnown,
  retry,
  lead,
}: Omit<ReturnType<typeof useContinue>, "holds"> & { lead: boolean }) {
  const title = homeRowLabels.continue;
  const first = items[0];
  if (error && !isKnown) return <DidntLoadShelf title={title} error={error} onRetry={retry} />;
  const beside = items.slice(1, 1 + besideLead(items.length));
  const below = items.slice(1 + beside.length);
  return (
    <RowPlace
      id="continue"
      title={title}
      lead={lead}
      loading={isPending}
      error={error}
      onRetry={retry}
    >
      {!first ? null : lead ? (
        <div className="grid min-w-0 gap-6">
          <ContinueLead item={first} beside={beside} />
          {/* A phone has no room beside the lead, so there the shelf holds them all. */}
          {!!beside.length && (
            <div className="md:hidden">
              <ContinueShelf items={items.slice(1)} />
            </div>
          )}
          {!!below.length && (
            <div className="max-md:hidden">
              <ContinueShelf items={below} />
            </div>
          )}
        </div>
      ) : (
        <ContinueShelf items={items} titled />
      )}
    </RowPlace>
  );
});

function ContinueLead({ item, beside }: { item: HistoryItem; beside: HistoryItem[] }) {
  const { canPlay, resume, removeFromContinue, menu } = useHistoryActions();
  const { connected } = useSessionGate();
  const { current, changeSection } = useShell();
  // Nothing else draws it again while something plays, and "3 hours ago" goes on.
  const now = useDurationClock();
  const caption = mediaCaption(item);
  const actions = menu(item, true);
  // Started from here it keeps its place, and the bar has its controls.
  const isPlaying = !!current && item.queueEntryId === current.id;
  return (
    <Lead
      label={homeRowLabels.continue}
      title={caption.title}
      meta={metaLine(
        caption.lead,
        item.creator?.title ?? caption.subtitle,
        !!item.lastPlayedAt && formatSeen(item.lastPlayedAt, now),
      )}
      thumbnail={item.thumbnail}
      images={item.images}
      shape={historyShape(item)}
      source={item.url}
      href={itemLocation("history", item.mediaId)}
      related={{ collection: item.collection, creator: item.creator }}
      menu={actions}
      progress={
        !isPlaying && !!item.duration && item.position > 0 ? (
          <ProgressLine position={item.position} duration={item.duration} />
        ) : undefined
      }
      beside={beside.map((next) => (
        <ContinueListRow key={next.mediaId} item={next} />
      ))}
    >
      {isPlaying ? (
        <Button data-page-first variant="secondary" size="lg" onClick={() => changeSection("Now")}>
          Open player
        </Button>
      ) : (
        <>
          <PlayButton
            pageFirst
            title={item.title}
            label={resumeVerb(item)}
            disabled={!canPlay(item)}
            onPlay={() => resume(item)}
            actions={waysOf(actions)}
          />
          <Button
            variant="ghost"
            size="icon-lg"
            aria-label={`Remove ${item.title} from Continue`}
            title="Remove from Continue"
            disabled={!connected}
            onClick={() => removeFromContinue(item)}
          >
            <X aria-hidden="true" />
          </Button>
        </>
      )}
    </Lead>
  );
}

function ContinueListRow({ item }: { item: HistoryItem }) {
  const { canPlay, resume, menu } = useHistoryActions();
  const caption = mediaCaption(item);
  return (
    <MediaRow
      compact
      className={besideRow}
      related={{ collection: item.collection, creator: item.creator }}
      shape={historyShape(item)}
      art={<MediaArtwork thumbnail={item.thumbnail} images={item.images} title={item.title} />}
      title={caption.title}
      meta={metaLine(caption.lead, timeLeft(item))}
      source={item.url}
      primary={{ label: resumeVerb(item), disabled: !canPlay(item), onClick: () => resume(item) }}
      menu={menu(item, true)}
    />
  );
}

function ContinueShelf({ items, titled = false }: { items: HistoryItem[]; titled?: boolean }) {
  const { canPlay, resume, menu } = useHistoryActions();
  const shape = shelfShape(items.map(historyShape));
  return (
    <Shelf
      title={homeRowLabels.continue}
      heading={titled}
      href={titled ? "/saved?tab=played" : undefined}
    >
      {items.map((item, index) => (
        <li key={item.mediaId} className="flex shrink-0">
          <MediaTile
            natural
            data-history-details={item.mediaId}
            data-page-first={(titled && index === 0) || undefined}
            related={{ collection: item.collection, creator: item.creator }}
            shape={shape}
            own={historyShape(item)}
            {...continueCaption(item)}
            source={item.url}
            thumbnail={item.thumbnail}
            images={item.images}
            progress={howFar(item)}
            aria-label={`${resumeVerb(item)} ${item.title}`}
            disabled={!canPlay(item)}
            onClick={() => resume(item)}
            menu={menu(item, true)}
          />
        </li>
      ))}
    </Shelf>
  );
}

type Holds = ReturnType<typeof useContinue>["holds"];

/** The first of what somebody saved and one plays, in Saved's order, but for what Continue holds. */
export const LaterRow = memo(function LaterRow({ holds }: { holds: Holds }) {
  const router = useRouter();
  const actions = useKeptActions(
    (list) => void router.navigate({ to: "/saved", search: { list } }),
  );
  const { saved, queries } = useSaved();
  const items = saved
    .filter((kept) => isOnHome(kept) && !(kept.kind === "later" && holds(kept.item)))
    .slice(0, shelfLength);
  const title = homeRowLabels.later;
  const shape = shelfShape(items.map((kept) => factsOf(kept).shape));
  const failing = queries.find(({ query }) => query.error)?.query;
  if (failing && !items.length)
    return <DidntLoadShelf title={title} error={failing.error} onRetry={failing.refetch} />;
  return (
    <RowPlace
      id="later"
      title={title}
      // All of Core's lists at once, so that nothing moves as the next one comes.
      loading={queries.some(({ query }) => query.isPending)}
      error={failing?.error}
      onRetry={failing?.refetch}
    >
      {!!items.length && (
        <Shelf title={title} href="/saved">
          {items.map((kept, index) => (
            <li key={kept.key} className="flex shrink-0">
              <KeptTile
                kept={kept}
                shape={shape}
                pageFirst={index === 0}
                primary={actions.primary(kept)}
                menu={actions.menu(kept, [])}
              />
            </li>
          ))}
        </Shelf>
      )}
    </RowPlace>
  );
});

function KeptTile({
  kept,
  shape,
  pageFirst,
  primary,
  menu,
}: {
  kept: Kept;
  shape: ArtShape;
  pageFirst: boolean;
  primary: ReturnType<ReturnType<typeof useKeptActions>["primary"]>;
  menu: MenuAction[];
}) {
  const { title, meta, shape: own } = factsOf(kept);
  const { kind, item } = kept;
  // A list and a station have no picture of an item, nor a page it leads to.
  const media = kind === "list" || kind === "radio" ? undefined : item;
  return (
    <MediaTile
      natural
      data-saved-details={kind === "later" ? item.id : undefined}
      data-page-first={pageFirst || undefined}
      related={media && { collection: media.collection, creator: media.creator }}
      shape={shape}
      own={own}
      title={title}
      meta={
        kind === "later"
          ? metaLine(mediaCaption(item).lead, item.creator?.title ?? item.subtitle)
          : meta
      }
      source={media?.url}
      thumbnail={media?.thumbnail}
      images={media?.images}
      aria-label={`${primary.label} ${title}`}
      href={primary.href}
      disabled={primary.disabled}
      onClick={primary.onClick}
      menu={menu}
    />
  );
}

/** What was played lately, but for what Continue holds. */
export const RecentRow = memo(function RecentRow({ holds }: { holds: Holds }) {
  const { credentials } = useShell();
  const { connected } = useSessionGate();
  const { openDetails, menu } = useHistoryActions();
  const selectRecent = useCallback(
    (data: { items: HistoryItem[] }) => data.items.filter((item) => !holds(item)),
    [holds],
  );
  const history = useQuery({
    ...historyQuery(credentials),
    enabled: connected,
    select: selectRecent,
  });
  const items = useKeptOrder(history.data ?? [], (item) => item.mediaId, !history.isPending).slice(
    0,
    shelfLength,
  );
  const title = homeRowLabels.recent;
  const shape = shelfShape(items.map(historyShape));
  if (history.error && !history.data)
    return <DidntLoadShelf title={title} error={history.error} onRetry={history.refetch} />;
  return (
    <RowPlace
      id="recent"
      title={title}
      loading={history.isPending}
      error={history.error}
      onRetry={history.refetch}
    >
      {!!items.length && (
        <Shelf title={title} href="/saved?tab=played">
          {items.map((item, index) => (
            <li key={item.mediaId} className="flex shrink-0">
              <MediaTile
                natural
                data-history-details={item.mediaId}
                data-page-first={index === 0 || undefined}
                related={{ collection: item.collection, creator: item.creator }}
                shape={shape}
                own={historyShape(item)}
                title={historyCaption(item).title}
                meta={metaLine(mediaCaption(item).lead, item.creator?.title ?? item.subtitle)}
                source={item.url}
                thumbnail={item.thumbnail}
                images={item.images}
                aria-label={`Details ${item.title}`}
                href={itemLocation("history", item.mediaId)}
                onClick={() => openDetails(item)}
                menu={menu(item, false)}
              />
            </li>
          ))}
        </Shelf>
      )}
    </RowPlace>
  );
});
