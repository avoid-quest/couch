import { useState, type FormEvent } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import { RowOptions } from "@/components/RowMenu";
import { SettingsSection } from "@/components/SettingsRow";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Switch } from "@avoid.quest/ui";
import type { SectionRow, useSectionRows } from "../section-rows";
import { Dialog, DialogContent, DialogTitle } from "@avoid.quest/ui";
import { LayerActions, LayerHeader } from "@/components/Layer";

/**
 * Home's device-owned visibility and order controls: each section's Switch beside its name, its moves at the row's end,
 * after the menu of a section a person added. The page names it, so the list has no heading of its own.
 */
export function SectionRowsSettings<Id extends string>({
  page,
  labels,
  layout,
  onRemove,
}: {
  page: string;
  labels: Partial<Record<Id, string>>;
  layout: ReturnType<typeof useSectionRows<Id>>;
  onRemove: (id: Id, name: string) => void;
}) {
  const [renaming, setRenaming] = useState<SectionRow<Id> | null>(null);
  const nameOf = (row: SectionRow<Id>) => row.name ?? labels[row.id];
  return (
    <SettingsSection>
      <ol aria-label={`${page} shelves`} className="mt-0!">
        {layout.rows.map((row, index) => (
          <li key={row.id}>
            <Field orientation="horizontal" className="gap-3 border-b py-2">
              <Switch
                size="sm"
                id={`${page.toLowerCase()}-row-${row.id}`}
                checked={row.shown}
                onCheckedChange={(checked) => layout.toggle(row.id, checked)}
              />
              <FieldLabel
                htmlFor={`${page.toLowerCase()}-row-${row.id}`}
                className="min-h-8 items-center text-body font-normal touch:min-h-11"
              >
                {nameOf(row)}
              </FieldLabel>
              <div className="-mr-2.5 flex gap-1">
                {row.name && (
                  <RowOptions
                    title={row.name}
                    actions={[
                      { label: "Rename", run: () => setRenaming(row) },
                      { label: `Remove from ${page}`, run: () => onRemove(row.id, row.name!) },
                    ]}
                  />
                )}
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`Move ${nameOf(row)} up`}
                  disabled={index === 0}
                  onClick={(event) => {
                    layout.move(row.id, -1);
                    if (index === 1)
                      event.currentTarget
                        .closest("li")
                        ?.querySelector<HTMLButtonElement>('[role="switch"]')
                        ?.focus();
                  }}
                >
                  <ChevronUp aria-hidden="true" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`Move ${nameOf(row)} down`}
                  disabled={index === layout.rows.length - 1}
                  onClick={(event) => {
                    layout.move(row.id, 1);
                    if (index === layout.rows.length - 2)
                      event.currentTarget
                        .closest("li")
                        ?.querySelector<HTMLButtonElement>('[role="switch"]')
                        ?.focus();
                  }}
                >
                  <ChevronDown aria-hidden="true" />
                </Button>
              </div>
            </Field>
          </li>
        ))}
      </ol>
      <Button variant="outline" className="self-start" onClick={layout.reset}>
        Reset to default
      </Button>
      <Dialog open={!!renaming} onOpenChange={(open) => !open && setRenaming(null)}>
        {renaming?.name && (
          <RenameSection
            name={renaming.name}
            onCancel={() => setRenaming(null)}
            onRename={(name) => {
              layout.rename(renaming.id, name);
              setRenaming(null);
            }}
          />
        )}
      </Dialog>
    </SettingsSection>
  );
}

function RenameSection({
  name,
  onRename,
  onCancel,
}: {
  name: string;
  onRename: (name: string) => void;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState(name);
  const next = draft.trim();
  function submit(event: FormEvent) {
    event.preventDefault();
    onRename(next);
  }
  return (
    <DialogContent size="lg">
      <LayerHeader>
        <DialogTitle className="wrap-anywhere">Rename {name}</DialogTitle>
      </LayerHeader>
      <form className="grid gap-4" onSubmit={submit}>
        <Field>
          <FieldLabel htmlFor="section-name">Name</FieldLabel>
          <Input
            id="section-name"
            autoComplete="off"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            required
          />
        </Field>
        <LayerActions>
          <Button type="button" variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
          <Button type="submit" disabled={!next || next === name}>
            Save
          </Button>
        </LayerActions>
      </form>
    </DialogContent>
  );
}
