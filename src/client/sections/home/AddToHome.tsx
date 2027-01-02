import {
  Button,
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
  Sheet,
  SheetContent,
  SheetTitle,
  SheetTrigger,
  useIsDesktop,
} from "@avoid.quest/ui";
import { useQuery } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { useState, type ReactNode } from "react";

import { providerFavoritesQuery } from "@/api/providers";
import { useShell } from "@/sections/shell/shell-context";
import { useSessionGate } from "@/session/session-context";

import { homeRowIds, isHomePage, type HomeRow } from "../../../shared/home";
import { rowName } from "./home-rows";
import { RowPreview } from "./RowPreview";

function Choices({
  rows,
  preview,
  onAdd,
}: {
  rows: HomeRow[];
  preview: (row: HomeRow) => ReactNode;
  onAdd: (row: HomeRow) => void;
}) {
  const { credentials } = useShell();
  const { connected } = useSessionGate();
  const saved = useQuery({
    ...providerFavoritesQuery(credentials),
    enabled: connected,
  });
  const own = homeRowIds.map((id): HomeRow => ({ id, shown: true }));
  const pages = (saved.data?.favorites ?? []).flatMap(
    ({ kind, url, title }): HomeRow[] =>
      kind !== "media" && isHomePage(url)
        ? [{ id: url, shown: true, name: title }]
        : []
  );
  const left = [...own, ...pages].filter(
    (row) => !rows.some((other) => other.id === row.id)
  );
  return (
    <>
      <ul data-nav-row className="grid grid-cols-2 gap-2 md:grid-cols-3">
        {left.map((row) => (
          <li key={row.id} className="min-w-0">
            <Button
              variant="ghost"
              tone="strong"
              ends="tight"
              className="grid h-auto w-full justify-stretch text-left whitespace-normal"
              aria-label={`Add ${rowName(row)}`}
              onClick={() => onAdd(row)}
            >
              <RowPreview className="mt-2 h-24">{preview(row)}</RowPreview>
              <span className="text-body mb-2 flex min-w-0 items-center gap-2 font-medium">
                <Plus aria-hidden="true" className="size-4 shrink-0" />
                <span className="truncate">{rowName(row)}</span>
              </span>
            </Button>
          </li>
        ))}
      </ul>
      <p className="text-meta text-muted-foreground">
        Any show, channel or list can be here: choose Add to Home in its menu.
      </p>
    </>
  );
}

export function AddToHome({
  rows,
  preview,
  onAdd,
}: {
  rows: HomeRow[];
  preview: (row: HomeRow) => ReactNode;
  onAdd: (row: HomeRow) => void;
}) {
  const [open, setOpen] = useState(false);
  const isDesktop = useIsDesktop();
  const trigger = (
    <Button variant="ghost">
      <Plus aria-hidden="true" />
      Add
    </Button>
  );
  const choices = (
    <Choices
      rows={rows}
      preview={preview}
      onAdd={(row) => {
        setOpen(false);
        onAdd(row);
      }}
    />
  );
  const title = "Add to Home";
  return isDesktop ? (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={trigger} />
      <PopoverContent
        align="end"
        finalFocus={false}
        className="max-h-(--available-height) w-176 max-w-(--available-width) overflow-y-auto"
      >
        <PopoverTitle>{title}</PopoverTitle>
        {choices}
      </PopoverContent>
    </Popover>
  ) : (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger render={trigger} />
      <SheetContent
        side="bottom"
        finalFocus={false}
        className="overflow-y-auto"
      >
        <div className="pb-foot flex flex-col gap-4 px-(--gutter) pt-4">
          <SheetTitle>{title}</SheetTitle>
          {choices}
        </div>
      </SheetContent>
    </Sheet>
  );
}
