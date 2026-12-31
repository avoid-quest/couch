import { ChevronUp } from "lucide-react";
import { Button } from "@avoid.quest/ui";
import { LiveClock } from "@/components/LiveClock";
import { ToolVolume } from "@/components/PlaybackTransport";
import type { ClientSessionState } from "@/session/session";
import type { Action } from "../../../shared/protocol";
import { liveTitle } from "../../../shared/live-input";
import { ListenButton } from "./ListenButton";
import { LiveMark } from "./LiveMark";
import { listeningWords, useListening } from "./useListening";

/** A Live in the now-playing bar: nobody here can pause it, so there is only one's own volume, Leave, and its page. */
export function LiveBar({
  state,
  connected,
  run,
  onOpen,
}: {
  state: ClientSessionState;
  connected: boolean;
  run: (action: Action) => Promise<boolean>;
  onOpen: () => void;
}) {
  const listening = useListening({ state, connected, run });
  const { source, word, error } = listening;
  if (!source) return null;
  const title = liveTitle(source),
    now = source.metadata?.description;
  const isFine = !error && (!word || word === listeningWords.listening);
  return (
    <div
      data-bar-row
      className="flex items-center gap-4 py-3 pr-4 pl-3 max-sm:gap-3 max-sm:p-2 [&_[data-size=icon-lg]]:size-(--player-target)"
    >
      <button
        type="button"
        tabIndex={-1}
        aria-hidden="true"
        className="shrink-0 cursor-pointer"
        onClick={onOpen}
      >
        <LiveMark className="h-14 rounded-md max-sm:h-12" />
      </button>
      <div data-bar-title className="grid min-w-0 flex-1 gap-1">
        <Button
          variant="link"
          className="h-auto min-h-0 w-full min-w-0 justify-start rounded-sm p-0 text-left text-(length:--text-title) leading-tight font-medium text-foreground touch:min-h-0 max-sm:text-(length:--text-body)"
          aria-label={`Open player: ${title}`}
          onClick={onOpen}
        >
          <span className="truncate" title={title}>
            {title}
          </span>
        </Button>
        <p className="flex min-w-0 text-meta text-muted-foreground">
          {isFine && (
            <>
              <LiveClock startedAt={source.startedAt} />
              {now && <span className="truncate whitespace-pre">, {now}</span>}
            </>
          )}
          <span
            role="status"
            title={error || undefined}
            className={isFine ? "sr-only" : "truncate"}
          >
            {error || word}
          </span>
        </p>
      </div>
      <div data-bar-tools className="-mr-2.5 flex shrink-0 items-center gap-1">
        {/* On a phone it stands on the page. */}
        <div className="contents max-sm:hidden">
          <ToolVolume state={state} connected={connected} run={run} />
        </div>
        <ListenButton listening={listening} />
        <Button
          data-player-last
          variant="ghost"
          size="icon-lg"
          aria-label="Open player"
          title="Open player"
          onClick={onOpen}
        >
          <ChevronUp aria-hidden="true" />
        </Button>
      </div>
    </div>
  );
}
