import { Fragment, type ReactNode } from "react";
import { PageHeader } from "@/components/PageHeader";
import { PlayingNow } from "@/sections/shell/PlayingNow";
import type { About } from "@/toasts";
import type { PlayOutput } from "../../../shared/play-on";
import { providerForUrl } from "../../../shared/providers";
import type { HistoryItem, HistorySelection } from "../../../shared/viewing";
import { useContinue } from "./continue";
import { useFilledRows } from "./filled-rows";
import { isHomePage, useHomeRows, type HomeRow } from "./home-rows";
import { LiveTvRow, SavedSourceRow, SourcesLine, sourceHomes } from "./HomeSources";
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

/**
 * Home: what else plays, then the rows. The first with something in it leads, large, when it is Continue or Live radio.
 * Each row asks for its own content and keeps its own place, so a slow source holds nothing else up.
 */
export function HomePage() {
  const { rows } = useHomeRows();
  const shown = rows.filter((row) => row.shown);
  const { holds, ...continued } = useContinue(shown.some((row) => row.id === "continue"));
  const isFilled = useFilledRows(shown, continued);
  const lead = shown.find((row) => isFilled(row.id) !== false)?.id;
  const row = ({ id, name = "" }: HomeRow): ReactNode => {
    if (isHomePage(id)) {
      const provider = providerForUrl(id);
      return provider && <PageShelf provider={provider} url={id} name={name} />;
    }
    if (id === "continue") return <ContinueRow {...continued} lead={lead === id} />;
    if (id === "later") return <LaterRow holds={holds} />;
    if (id === "recent") return <RecentRow holds={holds} />;
    if (id === "upNext") return <UpNextRow />;
    if (id === "radio") return <RadioRow lead={lead === id} />;
    if (id === "live-tv") return <LiveTvRow />;
    if (id === "sources") return <SourcesLine />;
    // Saved channels fail once, at the first of their rows.
    const first = shown.find(
      (other) => sourceHomes.some((home) => home === other.id) && isFilled(other.id) !== false,
    );
    return <SavedSourceRow provider={id} saysWhatFailed={first?.id === id} />;
  };
  return (
    <section data-page="Home" aria-label="Home" className="grid min-w-0 grid-cols-[minmax(0,1fr)]">
      <PageHeader title="Home" hidden />
      <PlayingNow />
      {shown.map((item) => (
        <Fragment key={item.id}>{row(item)}</Fragment>
      ))}
    </section>
  );
}
