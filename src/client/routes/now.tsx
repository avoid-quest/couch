import { Suspense, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { readPlayerSearch } from "../session/player-control";
import { LivePage } from "../sections/live/LivePage";
import { loadPlayerPage, playerPage } from "../sections/now/later-player-page";
import { livePlayback } from "../session/playback-controls";
import { useSessionGate } from "../session/session-context";

export const Route = createFileRoute("/now")({
  validateSearch: readPlayerSearch,
  // The page one comes from stays until the player is there.
  loader: async ({ context }) => {
    if (context.isLive === false) await loadPlayerPage();
  },
  component: NowRoute,
});

function NowRoute() {
  const { state, playerTarget } = useSessionGate();
  if (state && livePlayback(state)) return <LivePage state={state} />;
  // Until Core has said what plays, it may be a Live.
  return state || playerTarget ? <Player /> : null;
}

function Player() {
  const { queue } = Route.useSearch();
  const navigate = Route.useNavigate();
  const [Page] = useState(playerPage);
  return (
    <Suspense>
      <Page
        queueOpen={queue === true}
        onQueueOpenChange={(open) =>
          void navigate({
            search: (previous) => ({ ...previous, queue: open || undefined }),
            replace: true,
            state: (previous) => previous,
          })
        }
      />
    </Suspense>
  );
}
