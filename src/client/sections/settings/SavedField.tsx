import { useState, type ComponentProps, type FormEvent } from "react";
import { useMutation } from "@tanstack/react-query";
import { Check } from "lucide-react";
import { Input } from "@avoid.quest/ui";
import { Problem } from "@/components/Problem";
import { SettingsRow } from "@/components/SettingsRow";

/** A name that is saved when one leaves its field or presses Enter; a small sign in the field says so. */
export function SavedField({
  label,
  value,
  onSave,
  description,
  disabled,
  ...input
}: Pick<ComponentProps<typeof SettingsRow>, "label" | "description"> &
  Omit<ComponentProps<typeof Input>, "value" | "onChange" | "id"> & {
    id: string;
    value: string;
    onSave: (value: string) => Promise<unknown>;
  }) {
  const [draft, setDraft] = useState<string | null>(null);
  const saving = useMutation({ mutationFn: onSave, onSuccess: () => setDraft(null) });
  const save = (event?: FormEvent) => {
    event?.preventDefault();
    if (draft === null || saving.isPending) return;
    const next = draft.trim();
    if (!next || next === value) setDraft(null);
    else saving.mutate(next);
  };
  const problem = `${input.id}-problem`;
  return (
    <SettingsRow
      label={label}
      htmlFor={input.id}
      description={description}
      problem={
        <Problem
          id={problem}
          what="Couldn't save the name."
          error={saving.error}
          onRetry={() => save()}
        />
      }
    >
      <form className="relative w-full" onSubmit={save}>
        <Input
          autoComplete="off"
          maxLength={60}
          className="w-full pr-9"
          value={draft ?? value}
          disabled={disabled}
          aria-invalid={saving.isError}
          aria-describedby={saving.isError ? problem : undefined}
          onChange={(event) => {
            setDraft(event.target.value);
            saving.reset();
          }}
          onBlur={() => save()}
          onKeyDown={(event) => {
            if (event.key !== "Escape" || draft === null) return;
            event.preventDefault();
            event.stopPropagation();
            setDraft(null);
          }}
          {...input}
        />
        <span role="status">
          {saving.isSuccess && draft === null && (
            <>
              <Check
                aria-hidden="true"
                className="absolute top-1/2 right-3 size-4 -translate-y-1/2 text-muted-foreground"
              />
              <span className="sr-only">Saved</span>
            </>
          )}
        </span>
      </form>
    </SettingsRow>
  );
}
