import { createFileRoute } from "@tanstack/react-router";
import { readPlayerSearch } from "../session/player-control";
import { LivePage } from "../sections/live/LivePage";
import { PlayerPage } from "../sections/now/PlayerPage";
import { livePlayback } from "../session/playback-controls";
import { useSessionGate } from "../session/session-context";

export const Route = createFileRoute("/now")({
  validateSearch: readPlayerSearch,
  component: NowRoute,
});

function NowRoute() {
  const { state } = useSessionGate();
  return state && livePlayback(state) ? <LivePage state={state} /> : <Player />;
}

function Player() {
  const { queue } = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <PlayerPage
      queueOpen={queue === true}
      onQueueOpenChange={(open) =>
        void navigate({
          search: (previous) => ({ ...previous, queue: open || undefined }),
          replace: true,
          state: (previous) => previous,
        })
      }
    />
  );
}
