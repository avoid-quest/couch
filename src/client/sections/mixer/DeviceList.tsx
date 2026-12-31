import { useRef, useState, type ReactNode } from "react";
import { Button, ToggleGroup, ToggleGroupItem } from "@avoid.quest/ui";
import { FilterInput, underlined } from "@/components/ContentFilters";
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
          <FilterInput
            label="Find a device"
            placeholder="Find a device"
            value={query}
            onChange={setQuery}
            className="sm:max-w-none"
          />
          <ToggleGroup
            data-nav-row
            aria-label="Show"
            spacing={1}
            loopFocus={false}
            value={chosen ? [chosen] : []}
            onValueChange={([next]) => setFilter(next ?? null)}
            className="-ml-1 max-w-full flex-wrap"
          >
            {summary.map((item) => (
              <ToggleGroupItem key={item.filter} value={item.filter} className={underlined}>
                {item.label} <span className="tabular-nums">{item.count}</span>
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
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
          className={cn(pageLine, "text-(length:--text-meta) text-muted-foreground")}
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
            size="sm"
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
