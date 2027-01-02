import {
  Button,
  Input,
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "@avoid.quest/ui";
import {
  SortableHandle,
  SortableItem,
  SortableList,
} from "@avoid.quest/ui/sortable";
import { Eye, EyeOff, Pencil, Trash2, Undo2 } from "lucide-react";
import {
  useEffect,
  useRef,
  useState,
  type SubmitEvent,
  type ReactNode,
} from "react";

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

function Rename({
  name,
  onRename,
}: {
  name: string;
  onRename: (name: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(name);
  const next = draft.trim();
  const submit = (event: SubmitEvent) => {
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
        render={
          <Button
            variant="ghost"
            size="icon"
            aria-label={`Rename ${name}`}
            title="Rename"
          />
        }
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
          className="data-dragging:bg-solid min-w-0 data-dragging:shadow-2xl"
        >
          {/* oxlint-disable-next-line shadcn/no-arbitrary-values -- Handle, name, pictures and buttons stand under each other in every row. */}
          <div className="grid min-h-15 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 px-3 py-2 md:grid-cols-[auto_11rem_minmax(0,1fr)_auto]">
            <SortableHandle
              data-page-first={pageFirst || undefined}
              // oxlint-disable-next-line shadcn/no-restyle -- The handle lights up like the buttons at the other end.
              className="hover:text-foreground"
            />
            <p className="text-body min-w-0 font-medium wrap-anywhere">
              {name}
              {state && (
                <span className="text-meta text-muted-foreground ml-2 font-normal md:ml-0 md:block">
                  {state}
                </span>
              )}
            </p>
            <RowPreview
              className={cn(
                "max-h-24 max-md:col-span-2 max-md:col-start-2 max-md:row-start-2 max-md:max-h-20",
                state && "opacity-35"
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
                  <EyeOff
                    aria-hidden="true"
                    className="text-muted-foreground"
                  />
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
          </div>
        </li>
      }
    />
  );
}

export default function EditHome({
  rows,
  isFilled,
  preview,
  onDone,
}: {
  rows: HomeRow[];
  isFilled: (id: HomeRow["id"]) => boolean | undefined;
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
  const isFocusedThere = rows.some((row) => row.id === focused);
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- The focus goes to a row once the page shows it.
  useEffect(() => {
    if (!focused || !isFocusedThere) return;
    const row = [...(list.current?.children ?? [])].find(
      (child) => child instanceof HTMLElement && child.dataset.row === focused
    );
    if (!row) return;
    setFocused(undefined);
    row.scrollIntoView({ block: "nearest" });
    row.querySelector<HTMLElement>("[aria-roledescription=sortable]")?.focus();
  }, [focused, isFocusedThere]);
  const remove = (row: HomeRow, index: number) => {
    change({ remove: row.id });
    setFocused((rows[index + 1] ?? rows[index - 1])?.id);
  };
  const reset = () => {
    const pages = rows.filter((row) => isHomePage(row.id));
    const next = defaultHomeRows.toSpliced(1, 0, ...pages);
    change(
      ...defaultHomeRows.flatMap(({ id, shown }): HomeChange[] => {
        const row = rows.find((other) => other.id === id);
        if (!row) return [{ add: { id, shown }, after: [] }];
        return row.shown === shown ? [] : [{ id, shown }];
      }),
      { order: next.map((row) => row.id) }
    );
  };

  return (
    <div className="grid min-w-0 grid-cols-1 gap-4">
      <header
        data-nav-row
        className="strip flex items-center gap-1 max-md:px-(--gutter)"
      >
        <h1 className="text-heading mr-auto min-w-0 truncate font-semibold">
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
        onMove={({ id, ids }) =>
          change({ id, after: ids.slice(0, ids.indexOf(id)).toReversed() })
        }
      >
        {(ordered) => (
          <ol
            ref={list}
            aria-label="Rows of Home"
            // oxlint-disable-next-line shadcn/no-arbitrary-values -- The page stands still while a row is carried.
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
      <Button
        variant="secondary"
        className="justify-self-start"
        onClick={reset}
      >
        Reset to default
      </Button>
    </div>
  );
}
