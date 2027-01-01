import { createFileRoute } from "@tanstack/react-router";
import { Suspense, useState } from "react";

import { LivePage } from "../sections/live/LivePage";
import { loadPlayerPage, playerPage } from "../sections/now/later-player-page";
import { livePlayback } from "../session/playback-controls";
import { readPlayerSearch } from "../session/player-control";
import { useSessionGate } from "../session/session-context";

export const Route = createFileRoute("/now")({
  validateSearch: readPlayerSearch,
  loader: async ({ context }) => {
    if (context.isLive === false) await loadPlayerPage();
  },
  component: NowRoute,
});

function NowRoute() {
  const { state, playerTarget } = useSessionGate();
  if (state && livePlayback(state)) return <LivePage state={state} />;
  return state || playerTarget ? <Player /> : null;
}

function Player() {
  const { queue } = Route.useSearch();
  const navigate = Route.useNavigate();
  // oxlint-disable-next-line react/hook-use-state -- The player stays the one that was there when it opened.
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
