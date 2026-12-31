import { memo, useCallback } from "react";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { historyQuery } from "@/api/progress";
import { historyShape } from "@/art-shape";
import { MediaTile } from "@/components/MediaTile";
import type { MenuAction } from "@/components/RowMenu";
import { Shelf } from "@/components/Shelf";
import { itemLocation } from "@/detail-navigation";
import { historyCaption, mediaCaption, metaLine } from "@/media-caption";
import { factsOf, isOnHome, type Kept } from "@/sections/saved/kept";
import { useKeptActions } from "@/sections/saved/kept-actions";
import { useSaved } from "@/sections/saved/useKept";
import { useShell } from "@/sections/shell/shell-context";
import { useSessionGate } from "@/session/session-context";
import type { HistoryItem } from "../../../shared/viewing";
import { continueCaption, howFar, resumeVerb, timeLeft, type useContinue } from "./continue";
import { homeRowLabels, useKeptOrder } from "./home-rows";
import { DidntLoadShelf, shelfLength } from "./HomeSources";
import { useHistoryActions } from "./item-menus";
import { Lead, type Leading } from "./Lead";
import { RowPlace } from "./RowPlace";

/** What was left halfway: at the top of Home the latest stands large over all of them. */
export const ContinueRow = memo(function ContinueRow({
  items,
  isPending,
  error,
  isKnown,
  retry,
  lead,
}: Omit<ReturnType<typeof useContinue>, "holds"> & { lead: boolean }) {
  const title = homeRowLabels.continue;
  const { canPlay, resume, menu } = useHistoryActions();
  const { current, changeSection } = useShell();
  if (error && !isKnown) return <DidntLoadShelf title={title} error={error} onRetry={retry} />;
  const leading = items.map((item, index): Leading => {
    const caption = mediaCaption(item);
    const related = { collection: item.collection, creator: item.creator };
    const picture = {
      thumbnail: item.thumbnail,
      images: item.images,
      shape: historyShape(item),
    };
    // Started from here it keeps its place, and the bar has its controls.
    const isPlaying = !!current && item.queueEntryId === current.id;
    return {
      id: item.mediaId,
      title: caption.title,
      line: metaLine(caption.lead, item.creator?.title ?? caption.subtitle, timeLeft(item)),
      ...picture,
      href: itemLocation("history", item.mediaId),
      play: isPlaying
        ? { label: "Open player", run: () => changeSection("Now") }
        : { label: resumeVerb(item), run: () => resume(item), disabled: !canPlay(item) },
      menu: menu(item, true),
      related,
      tile: (
        <MediaTile
          key={item.mediaId}
          {...picture}
          data-history-details={item.mediaId}
          data-page-first={(!lead && index === 0) || undefined}
          related={related}
          {...continueCaption(item)}
          source={item.url}
          progress={howFar(item)}
          aria-label={`${resumeVerb(item)} ${item.title}`}
          disabled={!canPlay(item)}
          onClick={() => resume(item)}
          menu={menu(item, true)}
        />
      ),
    };
  });
  const [first, ...others] = leading;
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
        <Lead label={title} items={[first, ...others]} />
      ) : (
        <Shelf title={title} href="/saved?tab=played">
          {leading.map((item) => item.tile)}
        </Shelf>
      )}
    </RowPlace>
  );
});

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
            <KeptTile
              key={kept.key}
              kept={kept}
              pageFirst={index === 0}
              primary={actions.primary(kept)}
              menu={actions.menu(kept, [])}
            />
          ))}
        </Shelf>
      )}
    </RowPlace>
  );
});

function KeptTile({
  kept,
  pageFirst,
  primary,
  menu,
}: {
  kept: Kept;
  pageFirst: boolean;
  primary: ReturnType<ReturnType<typeof useKeptActions>["primary"]>;
  menu: MenuAction[];
}) {
  const { title, meta, shape } = factsOf(kept);
  const { kind, item } = kept;
  // A list and a station have no picture of an item, nor a page it leads to.
  const media = kind === "list" || kind === "radio" ? undefined : item;
  return (
    <MediaTile
      data-saved-details={kind === "later" ? item.id : undefined}
      data-page-first={pageFirst || undefined}
      related={media && { collection: media.collection, creator: media.creator }}
      shape={shape}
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
            <MediaTile
              key={item.mediaId}
              data-history-details={item.mediaId}
              data-page-first={index === 0 || undefined}
              related={{ collection: item.collection, creator: item.creator }}
              shape={historyShape(item)}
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
          ))}
        </Shelf>
      )}
    </RowPlace>
  );
});
