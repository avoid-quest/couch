import type { RefObject } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@avoid.quest/ui";
import { providerPageQuery } from "@/api/providers";
import { Description } from "@/components/DetailHeader";
import { titleFit, titleLength } from "@/components/Stage";
import { useEndTime } from "@/components/PlaybackTransport";
import { useDetailNavigation } from "@/detail-navigation";
import { queuePageUrl } from "@/original-page";
import type { ClientSessionState } from "@/session/session";
import { providerForUrl } from "../../../shared/providers";
import { usePlayerCopy } from "./usePlayerCopy";
import { usePlaying } from "./usePlaying";

/** What it is about: the show's own words, the item's, else its page's at the source, which only Info asks for. */
function useDescription() {
  const { credentials, connected, current, show } = usePlaying();
  const url = current && queuePageUrl(current);
  const provider = url ? providerForUrl(url) : undefined;
  const known = show?.description ?? current?.description;
  const page = useQuery({
    ...providerPageQuery(credentials, provider ?? "youtube", { url }),
    enabled: connected && !!provider && !known,
  });
  if (known) return { text: known };
  return {
    text: page.data?.description ?? page.data?.items.find((item) => item.url === url)?.description,
    isLoading: page.isLoading,
  };
}

/** What Info says, beside artwork in place and over a picture. */
export function InfoText() {
  const { live } = usePlaying();
  const { byline } = usePlayerCopy();
  const { text, isLoading } = useDescription();
  return (
    <>
      {byline && !live && <p className="text-sm text-pretty text-muted-foreground">{byline}</p>}
      <Description text={text} />
      {!text && !live && (
        <p role="status" className="text-sm text-muted-foreground">
          {isLoading ? "Loading…" : "No description."}
        </p>
      )}
    </>
  );
}

// Info over a picture opens on its first button, as the controls it hides would have held focus.
const focusFirstButton = (element: HTMLElement | null) => {
  element?.querySelector<HTMLElement>("button")?.focus({ preventScroll: true });
};

/** Info over a picture, in the place of the controls. */
export function PlayerInfo({
  region,
  onClose,
}: {
  region: RefObject<HTMLDivElement | null>;
  onClose: () => void;
}) {
  const detailNavigation = useDetailNavigation();
  const { state, title, radio } = usePlaying();
  const { detailHref, context } = usePlayerCopy();
  return (
    <div
      ref={region}
      id="player-info"
      data-player-info
      className="absolute inset-x-0 bottom-0 z-30 grid max-h-full gap-3 overflow-y-auto bg-linear-to-t from-black/95 from-55% to-transparent px-(--gutter) pt-24 pb-10 duration-200 motion-safe:animate-in motion-safe:fade-in-0"
    >
      {title && (
        <h2
          data-length={titleLength(title)}
          style={titleFit(title)}
          className="display-title min-w-0 text-balance sm:max-w-[62%]"
        >
          {title}
        </h2>
      )}
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 text-base text-muted-foreground [&_[data-media-context]]:text-base">
        {context}
        {!radio && <PlayerEndTime state={state} className="tabular-nums" />}
      </div>
      <InfoText />
      <div ref={focusFirstButton} data-nav-row className="mt-2 flex gap-2">
        <Button variant="secondary" onClick={onClose}>
          Close
        </Button>
        {detailHref && (
          <Button variant="secondary" onClick={() => detailNavigation.open(detailHref)}>
            Details
          </Button>
        )}
      </div>
    </div>
  );
}

// Clock ticks update their label without re-rendering the player, artwork and menus.
export function PlayerEndTime({
  state,
  className,
}: {
  state: ClientSessionState | null;
  className?: string;
}) {
  const ends = useEndTime(state);
  return ends ? (
    <p data-player-ends className={className}>
      {ends}
    </p>
  ) : null;
}
