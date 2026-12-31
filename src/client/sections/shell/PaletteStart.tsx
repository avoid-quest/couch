import { useQuery } from "@tanstack/react-query";
import { History, X } from "lucide-react";
import { continueQuery } from "@/api/progress";
import { CommandGroup, CommandItem } from "@/components/ui/command";
import { useHistoryHits } from "@/sections/find/useHouseHits";
import { useSessionGate } from "@/session/session-context";
import { HitRow } from "./PaletteResults";

const shown = 6;

/**
 * The palette before one types, under the chips: this device's recent searches, each with its Remove, and what was left
 * halfway, which goes on at a press as it does anywhere else. One column under the field; on the TV two, which the
 * arrows cross.
 */
export function PaletteStart({
  recents,
  menu,
  onMenu,
  onRecent,
  onForget,
  onRun,
}: {
  recents: string[];
  /** The row whose menu is open. */
  menu: string | null;
  onMenu: (id: string) => void;
  onRecent: (query: string) => void;
  /** Without a query, all of them. */
  onForget: (query?: string) => void;
  onRun: (run: () => void) => void;
}) {
  const { connected, credentials } = useSessionGate();
  const unfinished = useQuery({
    ...continueQuery(credentials ?? { origin: "", token: "" }),
    enabled: connected && !!credentials,
  });
  const halfway = useHistoryHits(unfinished.data?.items).slice(0, shown);
  return (
    <div className="grid gap-2 tv:grid-cols-2 tv:gap-x-8">
      {recents.length > 0 && (
        <div data-palette-column>
          <CommandGroup heading="Recent searches" data-search-recents>
            {recents.slice(0, shown).map((query) => (
              <CommandItem
                key={query}
                value={`recent:${query}`}
                onSelect={() => onRecent(query)}
                className="group/recent"
              >
                <History aria-hidden="true" className="text-muted-foreground" />
                <span className="min-w-0 flex-1 truncate">{query}</span>
                {/* The keyboard has Delete for it, and the TV the line below. */}
                <button
                  type="button"
                  tabIndex={-1}
                  aria-label={`Remove ${query}`}
                  title="Remove"
                  onPointerDown={(event) => event.preventDefault()}
                  onClick={(event) => {
                    event.stopPropagation();
                    onForget(query);
                  }}
                  className="-my-1.5 grid size-8 shrink-0 place-items-center rounded-full text-muted-foreground opacity-0 group-hover/recent:opacity-100 group-aria-selected/recent:opacity-100 hover:text-foreground touch:size-11 touch:opacity-100 tv:hidden"
                >
                  <X aria-hidden="true" className="size-4" />
                </button>
              </CommandItem>
            ))}
            <CommandItem
              value="forget"
              onSelect={() => onForget()}
              className="text-muted-foreground"
            >
              Clear recent searches
            </CommandItem>
          </CommandGroup>
        </div>
      )}
      {halfway.length > 0 && (
        <div data-palette-column>
          <CommandGroup heading="Continue">
            {halfway.map((hit) => (
              <HitRow
                key={hit.id}
                hit={hit}
                menu={menu === hit.id}
                onMenu={() => onMenu(hit.id)}
                onRun={onRun}
              />
            ))}
          </CommandGroup>
        </div>
      )}
    </div>
  );
}
