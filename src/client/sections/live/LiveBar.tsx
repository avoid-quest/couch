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
    <div data-bar-row data-live>
      <button
        type="button"
        tabIndex={-1}
        aria-hidden="true"
        className="shrink-0 cursor-pointer"
        onClick={onOpen}
      >
        <LiveMark className="h-12 rounded-sm max-sm:h-10.5" />
      </button>
      <div data-bar-title className="min-w-0 flex-1">
        <button
          type="button"
          className="block max-w-full cursor-pointer truncate text-left text-body"
          title={title}
          aria-label={`Open player: ${title}`}
          onClick={onOpen}
        >
          {title}
        </button>
        <p className="flex min-w-0 text-meta text-soft">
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
      <div data-bar-tools>
        {/* On a phone it stands on the page. */}
        <div className="contents max-sm:hidden">
          <ToolVolume state={state} connected={connected} run={run} />
        </div>
        <ListenButton listening={listening} />
      </div>
    </div>
  );
}
