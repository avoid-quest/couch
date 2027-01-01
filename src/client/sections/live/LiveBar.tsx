import { PlayerControl } from "@avoid.quest/ui";
import { LiveClock } from "@/components/LiveClock";
import { ToolVolume } from "@/components/PlaybackTransport";
import type { ClientSessionState } from "@/session/session";
import type { Action } from "../../../shared/protocol";
import { liveTitle } from "../../../shared/live-input";
import { BarFrame } from "@/sections/shell/BarFrame";
import type { Shown } from "@/sections/shell/NoticeLine";
import { ListenButton } from "./ListenButton";
import { LiveMark } from "./LiveMark";
import { listeningWords, useListening } from "./useListening";

/** A Live in the now-playing bar: nobody here can pause it, so there is only one's own volume, Leave, and its page. */
export function LiveBar({
  state,
  connected,
  run,
  onOpen,
  news,
}: {
  state: ClientSessionState;
  connected: boolean;
  run: (action: Action) => Promise<boolean>;
  onOpen: () => void;
  news?: Shown;
}) {
  const listening = useListening({ state, connected, run });
  const { source, word, error } = listening;
  if (!source) return null;
  const title = liveTitle(source),
    now = source.metadata?.description;
  const isFine = !error && (!word || word === listeningWords.listening);
  return (
    <BarFrame
      news={news}
      onOpen={onOpen}
      title={title}
      picture={<LiveMark className="h-12 rounded-sm @xl/now-playing-bar:h-14" />}
      subtitle={
        <span className="flex min-w-0">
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
        </span>
      }
      choices={
        <>
          {/* On a phone it stands on the page. */}
          <ToolVolume state={state} connected={connected} run={run} />
          <PlayerControl onPhone={1}>
            {/* The last sign of a bar ends at the page's edge, not its button; this one has a ground. */}
            <ListenButton listening={listening} className="mr-3.5" />
          </PlayerControl>
        </>
      }
    />
  );
}
