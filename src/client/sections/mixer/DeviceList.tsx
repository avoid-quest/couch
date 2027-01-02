import { Button, SearchInput } from "@avoid.quest/ui";
import { useRef, useState, type ReactNode } from "react";

import { FilterChoice } from "@/components/ContentFilters";
import { cn } from "@/lib/utils";
import { useOnce } from "@/once";
import {
  arrange,
  counts,
  crowded,
  orderOf,
  type Filter,
  type Row,
} from "@/session/where-it-plays";

import { pageLine } from "./parts";

export function DeviceList({
  rows,
  children,
}: {
  rows: Row[];
  children: (row: Row) => ReactNode;
}) {
  const order = useOnce(() => orderOf(rows));
  const [filter, setFilter] = useState<Filter | null>(null);
  const [query, setQuery] = useState("");
  const [showsOff, setShowsOff] = useState(false);
  const find = useRef<HTMLDivElement>(null);
  const summary = counts(rows),
    isMany = arrange(rows, order).listed > crowded;
  const chosen =
    isMany && summary.some((item) => item.filter === filter) ? filter : null;
  const { playing, rest, offline } = arrange(
    rows,
    order,
    chosen,
    isMany ? query : ""
  );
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
          <div
            data-nav-row
            className="tabs -mx-1 [scrollbar-width:none] overflow-x-auto"
          >
            <FilterChoice
              label="Show"
              value={chosen ?? undefined}
              onChange={setFilter}
              onClear={() => setFilter(null)}
              options={summary.map(({ filter: kind, label, count }) => ({
                value: kind,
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
          className={cn(pageLine, "text-muted-foreground text-xs")}
          onClick={() => setShowsOff(true)}
        >
          {offline.length === 1
            ? "1 device is off"
            : `${offline.length} devices are off`}
        </Button>
      )}
      {isMany && !shown.length && !offline.length && (
        <div className="flex items-center gap-3 px-1 py-2">
          <output className="text-meta text-muted-foreground block">
            No devices match.
          </output>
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
