import { History, X } from "lucide-react";

import { CommandGroup, CommandItem } from "@/components/ui/command";
import { useHistoryHits } from "@/sections/find/useHouseHits";
import { useContinue } from "@/sections/home/continue";

import { HitRow } from "./PaletteResults";

const shown = 6;

export function PaletteStart({
  recents,
  menu,
  onMenu,
  onRecent,
  onForget,
  onRun,
}: {
  recents: string[];
  menu: string | null;
  onMenu: (id: string) => void;
  onRecent: (query: string) => void;
  onForget: (query?: string) => void;
  onRun: (run: () => void) => void;
}) {
  const { items } = useContinue(true);
  const halfway = useHistoryHits(items).slice(0, shown);
  return (
    <div className="tv:grid-cols-2 tv:gap-x-8 grid gap-2">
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
                  className="text-muted-foreground hover:text-foreground touch:size-11 touch:opacity-100 tv:hidden -my-1.5 grid size-8 shrink-0 place-items-center rounded-md opacity-0 group-hover/recent:opacity-100 group-aria-selected/recent:opacity-100"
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
                onRun={(_, { run }) => run && onRun(run)}
              />
            ))}
          </CommandGroup>
        </div>
      )}
    </div>
  );
}
