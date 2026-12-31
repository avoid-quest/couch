import { useQuery } from "@tanstack/react-query";
import { Button } from "@avoid.quest/ui";
import { wasAnswered } from "@/session/what-failed";
import { DidntLoad } from "@/components/Problem";
import { MediaArtwork } from "@/components/MediaArtwork";
import { MediaList, MediaRow } from "@/components/MediaRow";
import { hasOnlySound, historyShape, majorityShape } from "@/art-shape";
import { usePlayOn } from "@/components/PlayOn";
import { historyQuery } from "@/api/progress";
import { apiSend } from "@/api/client";
import { itemLocation, useDetailNavigation } from "@/detail-navigation";
import { browserActions } from "@/original-page";
import { historyCaption, metaLine } from "@/media-caption";
import { formatDuration } from "@/time-format";
import { useOptionalSessionGate } from "@/session/session-context";
import { useShell } from "@/sections/shell/shell-context";
import { failed } from "@/toasts";
import type { HistoryItem } from "../../../shared/viewing";
import type { Credentials } from "../../session/session";
import { SavedEmpty, SavedStatus } from "./SavedStatus";
import type { PlayOutput } from "../../../shared/play-on";

/** How far an item got, in the meta line's words: what's left where Play resumes it, else its length. */
const progress = (item: HistoryItem) =>
  item.duration == null
    ? undefined
    : item.position > 0
      ? `${formatDuration(Math.max(0, item.duration - item.position))} left`
      : formatDuration(item.duration);

/** Queues what was played, last or next. Try again puts it where the first press would have. */
export function useQueuePlayed(credentials: Credentials) {
  const session = useOptionalSessionGate();
  return function queue(item: HistoryItem, placement?: "next") {
    void session
      ?.queue(item.title, () =>
        apiSend(credentials, `/api/progress/${encodeURIComponent(item.mediaId)}/queue`, {
          profileId: session.state?.activeProfile.id,
          placement,
        }),
      )
      .catch((reason) =>
        failed("Couldn't queue", reason, {
          about: item,
          retry: wasAnswered(reason) ? () => queue(item, placement) : undefined,
        }),
      );
  };
}

/**
 * History, newest first, as Saved's other tabs: one meta line and a "…". Each row opens its History Details, which also
 * holds Play from the start and Remove from Continue with Undo.
 */
export function PlayedSection({
  origin,
  token,
  connected,
  onFind,
}: Credentials & { connected: boolean; onFind?: () => void }) {
  // The session invalidates ["progress"] whenever anything plays or a removal changes it.
  const history = useQuery({ ...historyQuery({ origin, token }), enabled: connected });
  const details = useDetailNavigation();
  const shell = useShell();
  const session = useOptionalSessionGate();
  const { play } = usePlayOn();
  const items = connected ? (history.data?.items ?? []) : [];
  const loading = connected && history.isPending;
  const shape = majorityShape(items.map(historyShape));
  const queue = useQueuePlayed({ origin, token });
  return (
    <section aria-label="Played">
      <SavedStatus connected={connected} loading={loading} />
      {connected && history.error && (
        <DidntLoad title="Played didn't load" error={history.error} onRetry={history.refetch} />
      )}
      {connected && !loading && !history.error && !items.length && (
        <SavedEmpty
          title="Nothing played yet"
          action={onFind && <Button onClick={onFind}>Search</Button>}
        >
          Your watching and listening history will appear here.
        </SavedEmpty>
      )}
      {!!items.length && (
        <MediaList aria-label="Played">
          {items.map((item) => {
            const href = itemLocation("history", item.mediaId);
            const playable = connected && shell.available && !!(item.playable || item.queueEntryId);
            const start = (on?: PlayOutput[]) =>
              shell.playHistory(item, { fromStart: item.position === 0, on });
            const caption = historyCaption(item);
            return (
              <MediaRow
                key={item.mediaId}
                data-history-details={item.mediaId}
                source={item.url}
                art={
                  <MediaArtwork
                    thumbnail={item.thumbnail}
                    images={item.images}
                    title={item.title}
                  />
                }
                artFit="contain"
                shape={shape}
                own={historyShape(item)}
                title={caption.title}
                meta={metaLine(caption.meta, progress(item))}
                primary={{ label: "Details", href, onClick: () => details.open(href) }}
                menu={[
                  {
                    label: item.position > 0 ? "Resume" : "Play",
                    disabled: !playable,
                    run: () => void play(start),
                  },
                  {
                    label: "Play on",
                    disabled: !playable || !item.playable,
                    soundOnly: hasOnlySound(item.sourceLabel),
                    playOn: (on) => void play(start, on),
                  },
                  {
                    label: "Play next",
                    disabled: !connected || !session,
                    run: () => queue(item, "next"),
                  },
                  { label: "Queue", disabled: !connected || !session, run: () => queue(item) },
                  ...browserActions(item.url),
                ]}
              />
            );
          })}
        </MediaList>
      )}
    </section>
  );
}
