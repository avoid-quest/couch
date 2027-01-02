import { Button } from "@avoid.quest/ui";
import { useQuery } from "@tanstack/react-query";
import type { RefObject } from "react";

import { providerPageQuery } from "@/api/providers";
import { Description } from "@/components/DetailHeader";
import { useEndTime } from "@/components/PlaybackTransport";
import { useDetailNavigation } from "@/detail-navigation";
import { queuePageUrl } from "@/original-page";
import type { ClientSessionState } from "@/session/session";

import { providerForUrl } from "../../../shared/providers";
import { usePlayerCopy } from "./usePlayerCopy";
import { usePlaying } from "./usePlaying";

function useDescription(archive: ReturnType<typeof usePlayerCopy>["archive"]) {
  const { credentials, connected, current, show } = usePlaying();
  const url = current && queuePageUrl(current);
  const provider = url ? providerForUrl(url) : undefined;
  const known =
    show?.description ?? archive?.description ?? current?.description;
  const page = useQuery({
    ...providerPageQuery(credentials, provider ?? "youtube", { url }),
    enabled: connected && !!provider && !known,
  });
  if (known) return { text: known };
  return {
    text:
      page.data?.description ??
      page.data?.items.find((item) => item.url === url)?.description,
    isLoading: page.isLoading,
  };
}

export function InfoText() {
  const { byline, archive } = usePlayerCopy();
  const { text, isLoading } = useDescription(archive);
  return (
    <>
      {byline && (
        <p className="text-muted-foreground text-sm text-pretty">{byline}</p>
      )}
      <Description text={text} />
      {!text && (
        <output className="text-muted-foreground block text-sm">
          {isLoading ? "Loading…" : "No description."}
        </output>
      )}
    </>
  );
}

const focusFirstButton = (element: HTMLElement | null) => {
  element?.querySelector<HTMLElement>("button")?.focus({ preventScroll: true });
};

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
      className="motion-safe:animate-in motion-safe:fade-in-0 from-media/95 absolute inset-x-0 bottom-0 z-30 grid max-h-full gap-3 overflow-y-auto bg-linear-to-t from-55% to-transparent px-(--gutter) pt-24 pb-10 duration-200"
    >
      {title && (
        // oxlint-disable-next-line shadcn/no-arbitrary-values -- The title leaves a third of the picture free.
        <h2 className="text-page min-w-0 font-semibold text-balance wrap-anywhere sm:max-w-[62%]">
          {title}
        </h2>
      )}
      <div className="text-muted-foreground flex min-w-0 flex-wrap items-baseline gap-x-3 text-base [&_[data-media-context]]:text-base">
        {context}
        {!radio && <PlayerEndTime state={state} className="tabular-nums" />}
      </div>
      <InfoText />
      <div ref={focusFirstButton} data-nav-row className="mt-2 flex gap-2">
        <Button variant="secondary" onClick={onClose}>
          Close
        </Button>
        {detailHref && (
          <Button
            variant="secondary"
            onClick={() => detailNavigation.open(detailHref)}
          >
            Details
          </Button>
        )}
      </div>
    </div>
  );
}
