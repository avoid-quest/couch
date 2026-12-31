import { Fragment, useState, type ReactNode } from "react";
import { getRouteApi } from "@tanstack/react-router";
import { Button } from "@avoid.quest/ui";
import { lazyNamed, lazyPart, LoadBoundary } from "@/components/LazyPart";
import { DidntLoad } from "@/components/Problem";
import { PageHeader } from "@/components/PageHeader";
import { PlayingNow } from "@/sections/shell/PlayingNow";
import type { About } from "@/toasts";
import type { PlayOutput } from "../../../shared/play-on";
import { defaultHomeRows, isHomePage, type HomeRow } from "../../../shared/home";
import { providerForUrl } from "../../../shared/providers";
import type { HistoryItem, HistorySelection } from "../../../shared/viewing";
import { useContinue } from "./continue";
import { useFilledRows } from "./filled-rows";
import { ChannelsRow, PasteLink, useNothingYet } from "./FirstVisit";
import { useHomeRows } from "./home-rows";
import { LeadSkeleton } from "./Lead";
import { LiveTvRow, SavedSourceRow, SourcesLine, sourceHomes } from "./HomeSources";
import { NewRow } from "./NewRow";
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

const EditHome = lazyPart(() => import("./EditHome"));
const PageShelf = lazyNamed(
  () => import("./PageShelf"),
  (loaded) => loaded.PageShelf,
);
const route = getRouteApi("/");
const untouched = defaultHomeRows
  .filter((row) => row.shown)
  .map((row) => row.id)
  .join();

/**
 * Home: the house's rows. The first with something in it leads, large, when it is Continue or Live radio, and what else
 * plays stands right under it. Each row asks for its own content and keeps its own place, so a slow source holds nothing else up. Edit Home, at
 * its end, turns the page into its editor.
 */
export function HomePage() {
  const { edit } = route.useSearch();
  const navigate = route.useNavigate();
  const home = useHomeRows();
  const rows = home.data?.rows ?? [];
  const visible = edit ? rows : rows.filter((row) => row.shown);
  const { holds, ...continued } = useContinue(visible.some((row) => row.id === "continue"));
  const isFilled = useFilledRows(visible, continued);
  const nothingYet = useNothingYet();
  // It stays the first visit until somebody comes back, so nothing goes from under a press on Save.
  const [isFirstVisit, setIsFirstVisit] = useState(false);
  if (
    !isFirstVisit &&
    !edit &&
    home.data &&
    nothingYet &&
    visible.map((row) => row.id).join() === untouched
  )
    setIsFirstVisit(true);
  // Then something to play leads, and what one follows shows up under it.
  const first: (string | undefined)[] = isFirstVisit ? ["radio", "new"] : [];
  const shown = visible.toSorted(
    (a, b) =>
      Number(first.includes(b.id)) - Number(first.includes(a.id)) ||
      first.indexOf(a.id) - first.indexOf(b.id),
  );
  const lead = edit ? undefined : (first[0] ?? shown.find((row) => isFilled(row.id) !== false)?.id);
  // Saved channels fail once, at the first of their rows.
  const firstSource = shown.find(
    (row) => sourceHomes.some((home) => home === row.id) && isFilled(row.id) !== false,
  )?.id;
  const row = ({ id, name = "" }: HomeRow): ReactNode => {
    if (isHomePage(id)) {
      const provider = providerForUrl(id);
      return (
        provider && (
          <LoadBoundary title={`${name || "Section"} didn't load`}>
            <PageShelf provider={provider} url={id} name={name} />
          </LoadBoundary>
        )
      );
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
        <LoadBoundary page title="Home editor didn't load">
          {home.data && (
            <EditHome
              rows={rows}
              isFilled={isFilled}
              preview={row}
              onDone={() => void navigate({ search: {}, replace: true })}
            />
          )}
        </LoadBoundary>
      ) : (
        <>
          <PageHeader title="Home" hidden />
          {home.isPending && <LeadSkeleton />}
          {home.data && !lead && <PlayingNow />}
          {home.error && !home.data && (
            <DidntLoad
              page
              title="Home didn't load"
              error={home.error}
              onRetry={() => home.refetch()}
            />
          )}
          {shown.map((item) => (
            <Fragment key={item.id}>
              {row(item)}
              {item.id === lead && <PlayingNow />}
              {isFirstVisit && item.id === "radio" && <ChannelsRow />}
              {isFirstVisit && item.id === "new" && <PasteLink />}
            </Fragment>
          ))}
          {home.data && (
            <Button
              variant="secondary"
              className="justify-self-start"
              onPointerEnter={EditHome.preload}
              onFocus={EditHome.preload}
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
