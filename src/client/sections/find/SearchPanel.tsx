import { linkOf, type SearchRouteState } from "@/search-route";
import { useEnqueueVideoQuality } from "@/video-quality";
import type { SourceKind } from "@/components/sourceTypes";
import type { Action } from "../../../shared/protocol";
import { linkTarget, type ProviderItem, type VideoQuality } from "../../../shared/providers";
import { PastedLink } from "./PastedLink";
import { PastedList } from "./PastedList";
import { SearchResults } from "./SearchResults";

export type Props = {
  origin: string;
  token: string;
  connected: boolean;
  canPlay: boolean;
  active: boolean;
  defaultQuality?: VideoQuality;
  onCommand?: (action: Action) => Promise<boolean>;
  onManageSources?: (source?: SourceKind) => void;
  onOpenCollection?: (item: ProviderItem) => void;
  searchState: SearchRouteState;
  onSearchChange: (state: SearchRouteState) => void;
};

/** The search page (`searchState`, the route's): what the header's words find, or the page of a pasted link. */
export function SearchPanel(props: Props) {
  const [quality, setQuality, resetQuality] = useEnqueueVideoQuality(
    props.defaultQuality ?? "auto",
  );
  const url = linkOf(props.searchState.query);
  if (!url)
    return (
      <SearchResults
        searchState={props.searchState}
        onSearchChange={props.onSearchChange}
        onManageSources={props.onManageSources && (() => props.onManageSources?.())}
        active={props.active}
        connected={props.connected}
      />
    );
  return (
    <section className="min-w-0 space-y-8" aria-label="Pasted link">
      {linkTarget(url)?.shape === "playlist" ? (
        <PastedList key={url} url={url} {...props} quality={quality} onDone={resetQuality} />
      ) : (
        <PastedLink
          key={url}
          url={url}
          {...props}
          quality={quality}
          onQualityChange={setQuality}
          onDone={resetQuality}
        />
      )}
    </section>
  );
}
