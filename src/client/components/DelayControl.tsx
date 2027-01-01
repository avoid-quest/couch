import { useState, type FormEvent } from "react";
import { Button, Input } from "@avoid.quest/ui";

/** A seconds field with Apply, under the label of its settings row. */
export function DelayControl({
  id,
  value,
  disabled,
  onApply,
}: {
  id: string;
  value: number;
  disabled: boolean;
  onApply: (delay: number) => Promise<boolean>;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function apply(event: FormEvent) {
    event.preventDefault();
    if (draft === null) return;
    setPending(true);
    try {
      if (await onApply(Number(draft))) setDraft(null);
    } finally {
      setPending(false);
    }
  }

  return (
    <form className="grid gap-2" onSubmit={(event) => void apply(event)}>
      <div className="flex items-center gap-2">
        <Input
          id={id}
          className="w-24"
          type="number"
          min={-10}
          max={10}
          step={0.1}
          required
          value={draft ?? Number(value.toFixed(2))}
          disabled={disabled || pending}
          onChange={(event) => setDraft(event.target.value)}
        />
        <span className="text-sm text-muted-foreground">s</span>
        <Button type="submit" variant="secondary" disabled={disabled || pending || draft === null}>
          {pending ? "Applying…" : "Apply"}
        </Button>
      </div>
    </form>
  );
}
