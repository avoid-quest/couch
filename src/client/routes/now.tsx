import { createFileRoute } from "@tanstack/react-router";
import { readPlayerSearch } from "../session/player-control";
import { PlayerPage } from "../sections/now/PlayerPage";

export const Route = createFileRoute("/now")({
  validateSearch: readPlayerSearch,
  component: NowRoute,
});

function NowRoute() {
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
