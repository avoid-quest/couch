import { lazyPart } from "@avoid.quest/ui";

import { LoadBoundary } from "@/components/LoadBoundary";
import { ignore } from "@/ignore";
import type { useSessionGate } from "@/session/session-context";

const TvAppearancePreview = lazyPart(() =>
  import("./TvAppearancePreview").then((loaded) => ({
    default: loaded.TvAppearancePreview,
  }))
);
const TvRest = lazyPart(() =>
  import("./TvRest").then((loaded) => ({ default: loaded.TvRest }))
);
export function TvScreens({
  gate: { state, credentials, connected },
  isPaired,
  isPreviewing,
  onPreviewFailed,
}: {
  gate: ReturnType<typeof useSessionGate>;
  isPaired: boolean;
  isPreviewing: boolean;
  onPreviewFailed: (error: unknown) => void;
}) {
  const status = state?.player.status;
  return (
    <>
      {isPaired && (
        <LoadBoundary title="Rest screen didn't load" onError={ignore}>
          <TvRest playing={status === "playing" || status === "loading"} />
        </LoadBoundary>
      )}
      {isPreviewing && state?.appearance && (
        <LoadBoundary
          title="Display size preview didn't load"
          onError={onPreviewFailed}
        >
          <TvAppearancePreview
            appearance={state.appearance}
            credentials={credentials}
            connected={connected}
          />
        </LoadBoundary>
      )}
    </>
  );
}
