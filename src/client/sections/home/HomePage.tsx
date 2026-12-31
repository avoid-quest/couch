import { Fragment, lazy, Suspense, type ReactNode } from "react";
import { getRouteApi } from "@tanstack/react-router";
import { Button } from "@avoid.quest/ui";
import { DidntLoad } from "@/components/Problem";
import { PageHeader } from "@/components/PageHeader";
import { PlayingNow } from "@/sections/shell/PlayingNow";
import type { About } from "@/toasts";
import type { PlayOutput } from "../../../shared/play-on";
import { isHomePage, type HomeRow } from "../../../shared/home";
import { providerForUrl } from "../../../shared/providers";
import type { HistoryItem, HistorySelection } from "../../../shared/viewing";
import { useContinue } from "./continue";
import { useFilledRows } from "./filled-rows";
import { useHomeRows } from "./home-rows";
import { LeadSkeleton } from "./Lead";
import { LiveTvRow, SavedSourceRow, SourcesLine, sourceHomes } from "./HomeSources";
import { NewRow } from "./NewRow";
import { PageShelf } from "./PageShelf";
import { RadioRow } from "./RadioRow";
import { UpNextRow } from "./UpNextRow";
import { ContinueRow, LaterRow, RecentRow } from "./YourRows";

/** How an item plays or queues: on the Devices Play on names, or next in Up next. */
export type PlayHow = { on?: PlayOutput[]; placement?: "next" };
/** From where people left it, from the start, or from a second of it. */
export type HistoryPlayback = (
  item: Pick<HistoryItem, "mediaId" | "playable" | "queueEntryId"> & About,
  options: {
    fromStart?: boolean;
    position?: number;
    on?: PlayOutput[];
    selection?: HistorySelection;
  },
) => Promise<boolean>;

const EditHome = lazy(() => import("./EditHome"));
const route = getRouteApi("/");

/**
 * Home: what else plays, then the house's rows. The first with something in it leads, large, when it is Continue or Live
 * radio. Each row asks for its own content and keeps its own place, so a slow source holds nothing else up. Edit Home, at
 * its end, turns the page into its editor.
 */
export function HomePage() {
  const { edit } = route.useSearch();
  const navigate = route.useNavigate();
  const home = useHomeRows();
  const rows = home.data?.rows ?? [];
  const shown = edit ? rows : rows.filter((row) => row.shown);
  const { holds, ...continued } = useContinue(shown.some((row) => row.id === "continue"));
  const isFilled = useFilledRows(shown, continued);
  const lead = edit ? undefined : shown.find((row) => isFilled(row.id) !== false)?.id;
  // Saved channels fail once, at the first of their rows.
  const firstSource = shown.find(
    (row) => sourceHomes.some((home) => home === row.id) && isFilled(row.id) !== false,
  )?.id;
  const row = ({ id, name = "" }: HomeRow): ReactNode => {
    if (isHomePage(id)) {
      const provider = providerForUrl(id);
      return provider && <PageShelf provider={provider} url={id} name={name} />;
    }
    if (id === "continue") return <ContinueRow {...continued} lead={lead === id} />;
    if (id === "new") return <NewRow />;
    if (id === "later") return <LaterRow holds={holds} />;
    if (id === "recent") return <RecentRow holds={holds} />;
    if (id === "upNext") return <UpNextRow />;
    if (id === "radio") return <RadioRow lead={lead === id} />;
    if (id === "live-tv") return <LiveTvRow />;
    if (id === "sources") return <SourcesLine />;
    return <SavedSourceRow provider={id} saysWhatFailed={firstSource === id} />;
  };
  return (
    <section data-page="Home" aria-label="Home" className="grid min-w-0 grid-cols-[minmax(0,1fr)]">
      {edit ? (
        <Suspense>
          {home.data && (
            <EditHome
              rows={rows}
              isFilled={isFilled}
              preview={row}
              onDone={() => void navigate({ search: {}, replace: true })}
            />
          )}
        </Suspense>
      ) : (
        <>
          <PageHeader title="Home" hidden />
          <PlayingNow />
          {home.isPending && <LeadSkeleton label="Home" />}
          {home.error && !home.data && (
            <DidntLoad
              page
              title="Home didn't load"
              error={home.error}
              onRetry={() => home.refetch()}
            />
          )}
          {shown.map((item) => (
            <Fragment key={item.id}>{row(item)}</Fragment>
          ))}
          {home.data && (
            <Button
              variant="secondary"
              size="lg"
              className="justify-self-start"
              onClick={() => void navigate({ search: { edit: true } })}
            >
              Edit Home
            </Button>
          )}
        </>
      )}
    </section>
  );
}
