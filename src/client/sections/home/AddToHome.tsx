import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Plus } from "lucide-react";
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
} from "@avoid.quest/ui";
import { providerFavoritesQuery } from "@/api/providers";
import { useShell } from "@/sections/shell/shell-context";
import { useSessionGate } from "@/session/session-context";
import { useDesktop } from "@/useDesktop";
import { homeRowIds, isHomePage, type HomeRow } from "../../../shared/home";
import { rowName } from "./home-rows";
import { RowPreview } from "./RowPreview";

/** What Home doesn't hold yet, each as it would look there: Couch's own rows, then the channels and shows that are saved. */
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
  const isDesktop = useDesktop();
  const trigger = (
    <Button variant="ghost" size="lg">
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
      {/* The row that was added takes the focus. */}
      <PopoverContent
        align="end"
        finalFocus={false}
        className="max-h-(--available-height) w-[44rem] max-w-(--available-width) overflow-y-auto"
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
        className="gap-4 overflow-y-auto rounded-t-lg px-(--gutter) pt-4 pb-[max(1.5rem,env(safe-area-inset-bottom))]"
      >
        <SheetTitle>{title}</SheetTitle>
        {choices}
      </SheetContent>
    </Sheet>
  );
}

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
  const saved = useQuery({ ...providerFavoritesQuery(credentials), enabled: connected });
  const own = homeRowIds.map((id): HomeRow => ({ id, shown: true }));
  const pages = (saved.data?.favorites ?? []).flatMap(({ kind, url, title }): HomeRow[] =>
    kind !== "media" && isHomePage(url) ? [{ id: url, shown: true, name: title }] : [],
  );
  const left = [...own, ...pages].filter((row) => !rows.some((other) => other.id === row.id));
  return (
    <>
      <ul data-nav-row className="grid grid-cols-2 gap-x-4 gap-y-5 md:grid-cols-3">
        {left.map((row) => (
          <li key={row.id} className="min-w-0">
            <Button
              variant="ghost"
              className="grid h-auto w-full justify-stretch gap-2 rounded-md p-0 text-left whitespace-normal"
              aria-label={`Add ${rowName(row)}`}
              onClick={() => onAdd(row)}
            >
              <RowPreview className="h-24 rounded-md bg-secondary px-3 py-2">
                {preview(row)}
              </RowPreview>
              <span className="flex min-w-0 items-center gap-2 text-body font-medium">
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
