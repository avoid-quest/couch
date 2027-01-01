import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Eye, EyeOff, Pencil, Trash2, Undo2 } from "lucide-react";
import {
  Button,
  Input,
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "@avoid.quest/ui";
import { SortableHandle, SortableItem, SortableList } from "@avoid.quest/ui/sortable";
import { useChangeHome } from "@/api/home";
import { cn } from "@/lib/utils";
import { useShell } from "@/sections/shell/shell-context";
import {
  defaultHomeRows,
  isHomePage,
  undoOf,
  type HomeChange,
  type HomeRow,
} from "../../../shared/home";
import { AddToHome } from "./AddToHome";
import { rowName } from "./home-rows";
import { RowPreview } from "./RowPreview";

/**
 * Home, turned into its editor: every row small, with a handle to carry it, and what it can do. Each change is the
 * house's at once; Undo takes back what was done here, one press at a time.
 */
export default function EditHome({
  rows,
  isFilled,
  preview,
  onDone,
}: {
  rows: HomeRow[];
  isFilled: (id: HomeRow["id"]) => boolean | undefined;
  /** The row as Home shows it. */
  preview: (row: HomeRow) => ReactNode;
  onDone: () => void;
}) {
  const { credentials } = useShell();
  const send = useChangeHome(credentials);
  const list = useRef<HTMLOListElement>(null);
  const [past, setPast] = useState<HomeChange[][]>([]);
  const [carriedByKeys, setCarriedByKeys] = useState(false);
  const [focused, setFocused] = useState<string>();
  const change = (...changes: HomeChange[]) => {
    setPast([...past, undoOf(rows, changes)]);
    send(changes);
  };
  const undo = () => {
    const last = past.at(-1);
    if (!last) return;
    setPast(past.slice(0, -1));
    send(last);
  };
  // The row just added, or the one that took a removed one's place.
  useEffect(() => {
    if (!focused) return;
    const row = [...(list.current?.children ?? [])].find(
      (child) => child instanceof HTMLElement && child.dataset.row === focused,
    );
    if (!row) return;
    setFocused(undefined);
    row.scrollIntoView({ block: "nearest" });
    row.querySelector<HTMLElement>("[aria-roledescription=sortable]")?.focus();
  }, [focused, rows]);
  const remove = (row: HomeRow, index: number) => {
    change({ remove: row.id });
    setFocused((rows[index + 1] ?? rows[index - 1])?.id);
  };
  // The added rows stay, after the first as when they were added.
  const reset = () => {
    const pages = rows.filter((row) => isHomePage(row.id));
    const next = defaultHomeRows.toSpliced(1, 0, ...pages);
    change(
      ...defaultHomeRows.flatMap(({ id, shown }): HomeChange[] => {
        const row = rows.find((other) => other.id === id);
        if (!row) return [{ add: { id, shown }, after: [] }];
        return row.shown === shown ? [] : [{ id, shown }];
      }),
      { order: next.map((row) => row.id) },
    );
  };

  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <header data-nav-row className="strip flex items-center gap-1 max-md:px-(--gutter)">
        <h1 className="mr-auto min-w-0 truncate text-heading font-semibold">
          {carriedByKeys ? "Up or down, then OK" : "Edit Home"}
        </h1>
        <Button
          variant="ghost"
          size="icon"
          aria-label="Undo"
          title="Undo"
          disabled={!past.length}
          onClick={undo}
        >
          <Undo2 aria-hidden="true" />
        </Button>
        <AddToHome
          rows={rows}
          preview={preview}
          onAdd={(row) => {
            change({ add: row, after: rows.map(({ id }) => id).toReversed() });
            setFocused(row.id);
          }}
        />
        <Button onClick={onDone}>Done</Button>
      </header>
      <SortableList
        items={rows}
        nameOf={rowName}
        onCarry={(by) => setCarriedByKeys(by === "keys")}
        onMove={({ id, ids }) => change({ id, after: ids.slice(0, ids.indexOf(id)).toReversed() })}
      >
        {(ordered) => (
          // A row that is put down stands under the eye: the page doesn't follow those that made room.
          <ol
            ref={list}
            aria-label="Rows of Home"
            className="-mx-3 grid min-w-0 [overflow-anchor:none]"
          >
            {ordered.map((row, index) => (
              <EditedRow
                key={row.id}
                row={row}
                pageFirst={index === 0}
                isEmpty={isFilled(row.id) === false}
                onShow={(shown) => change({ id: row.id, shown })}
                onRename={(name) => change({ id: row.id, name })}
                onRemove={() => remove(row, index)}
              >
                {preview(row)}
              </EditedRow>
            ))}
          </ol>
        )}
      </SortableList>
      <Button variant="secondary" className="justify-self-start" onClick={reset}>
        Reset to default
      </Button>
    </div>
  );
}

function EditedRow({
  row,
  pageFirst,
  isEmpty,
  onShow,
  onRename,
  onRemove,
  children,
}: {
  row: HomeRow;
  /** Its handle is where the page starts. */
  pageFirst: boolean;
  isEmpty: boolean;
  onShow: (shown: boolean) => void;
  onRename: (name: string) => void;
  onRemove: () => void;
  children: ReactNode;
}) {
  const name = rowName(row);
  const state = !row.shown ? "Hidden" : isEmpty ? "Empty" : undefined;
  const verb = row.shown ? "Hide" : "Show";
  return (
    <SortableItem
      id={row.id}
      render={
        <li
          data-row={row.id}
          data-nav-row
          className={cn(
            "grid min-h-15 min-w-0 items-center gap-x-3 rounded-md px-3 py-2",
            "grid-cols-[auto_minmax(0,1fr)_auto] md:grid-cols-[auto_11rem_minmax(0,1fr)_auto]",
            "data-dragging:bg-solid data-dragging:shadow-2xl",
          )}
        >
          <SortableHandle
            data-page-first={pageFirst || undefined}
            className="hover:text-foreground"
          />
          <p className="min-w-0 text-body font-medium wrap-anywhere">
            {name}
            {state && (
              <span className="ml-2 text-meta font-normal text-muted-foreground md:ml-0 md:block">
                {state}
              </span>
            )}
          </p>
          <RowPreview
            className={cn(
              "max-h-24 max-md:col-span-2 max-md:col-start-2 max-md:row-start-2 max-md:max-h-20",
              state && "opacity-35",
            )}
          >
            {children}
          </RowPreview>
          <div className="flex items-center gap-0.5">
            {isHomePage(row.id) && <Rename name={name} onRename={onRename} />}
            <Button
              variant="ghost"
              size="icon"
              aria-label={`${verb} ${name}`}
              title={verb}
              onClick={() => onShow(!row.shown)}
            >
              {row.shown ? (
                <Eye aria-hidden="true" />
              ) : (
                <EyeOff aria-hidden="true" className="text-muted-foreground" />
              )}
            </Button>
            <Button
              variant="ghost"
              size="icon"
              aria-label={`Remove ${name}`}
              title="Remove"
              onClick={onRemove}
            >
              <Trash2 aria-hidden="true" />
            </Button>
          </div>
        </li>
      }
    />
  );
}

function Rename({ name, onRename }: { name: string; onRename: (name: string) => void }) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(name);
  const next = draft.trim();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setOpen(false);
    if (next !== name) onRename(next);
  };
  return (
    <Popover
      open={open}
      onOpenChange={(isOpen) => {
        setOpen(isOpen);
        setDraft(name);
      }}
    >
      <PopoverTrigger
        render={<Button variant="ghost" size="icon" aria-label={`Rename ${name}`} title="Rename" />}
      >
        <Pencil aria-hidden="true" />
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80">
        <PopoverTitle className="sr-only">Rename {name}</PopoverTitle>
        <form className="flex gap-2" onSubmit={submit}>
          <Input
            aria-label="Name"
            autoComplete="off"
            maxLength={300}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
          />
          <Button type="submit" disabled={!next}>
            Save
          </Button>
        </form>
      </PopoverContent>
    </Popover>
  );
}
