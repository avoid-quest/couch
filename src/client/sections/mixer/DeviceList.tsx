import { useRef, useState, type ReactNode } from "react";
import { Button, SearchInput } from "@avoid.quest/ui";
import { FilterChoice } from "@/components/ContentFilters";
import { cn } from "@/lib/utils";
import { arrange, counts, crowded, orderOf, type Filter, type Row } from "@/session/where-it-plays";
import { pageLine } from "./parts";

/**
 * The devices that play first, then the others, each in its place until the mixer closes. The ones that are off fold
 * into a line, and many of them have a search and filters.
 */
export function DeviceList({ rows, children }: { rows: Row[]; children: (row: Row) => ReactNode }) {
  // Taken as it opens: nothing moves under a finger or the focus.
  const [order] = useState(() => orderOf(rows));
  const [filter, setFilter] = useState<Filter | null>(null);
  const [query, setQuery] = useState("");
  const [showsOff, setShowsOff] = useState(false);
  const find = useRef<HTMLDivElement>(null);
  // The filters and the search count only while they show: a device that goes off or a count that clears drops them.
  const summary = counts(rows),
    isMany = arrange(rows, order).listed > crowded;
  const chosen = isMany && summary.some((item) => item.filter === filter) ? filter : null;
  const { playing, rest, offline } = arrange(rows, order, chosen, isMany ? query : "");
  const shown = [...playing, ...rest, ...(showsOff ? offline : [])];
  return (
    <>
      {isMany && (
        <div ref={find} className="grid gap-1 pb-1">
          <SearchInput
            aria-label="Find a device"
            placeholder="Find a device"
            autoComplete="off"
            clearLabel="Clear filter"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onClear={() => setQuery("")}
          />
          <div data-nav-row className="tabs -mx-1 overflow-x-auto [scrollbar-width:none]">
            <FilterChoice
              label="Show"
              value={chosen ?? undefined}
              onChange={setFilter}
              onClear={() => setFilter(null)}
              options={summary.map(({ filter, label, count }) => ({
                value: filter,
                label: `${label} ${count}`,
              }))}
            />
          </div>
        </div>
      )}
      <ul aria-label="Devices" className="grid">
        {shown.map((row) => (
          <li key={row.device.id} data-device={row.device.id}>
            {children(row)}
          </li>
        ))}
      </ul>
      {!showsOff && offline.length > 0 && (
        <Button
          variant="ghost"
          className={cn(pageLine, "text-xs text-muted-foreground")}
          onClick={() => setShowsOff(true)}
        >
          {offline.length === 1 ? "1 device is off" : `${offline.length} devices are off`}
        </Button>
      )}
      {isMany && !shown.length && !offline.length && (
        <div className="flex items-center gap-3 px-1 py-2">
          <p role="status" className="text-meta text-muted-foreground">
            No devices match.
          </p>
          <Button
            variant="ghost"
            onClick={() => {
              setFilter(null);
              setQuery("");
              find.current?.querySelector("input")?.focus();
            }}
          >
            Clear filters
          </Button>
        </div>
      )}
    </>
  );
}
