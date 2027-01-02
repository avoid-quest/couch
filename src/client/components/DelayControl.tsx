import { Button, Input } from "@avoid.quest/ui";
import { useState, type SubmitEvent } from "react";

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

  async function apply(event: SubmitEvent) {
    event.preventDefault();
    if (draft === null) return;
    setPending(true);
    await onApply(Number(draft))
      .then((isApplied) => isApplied && setDraft(null))
      .finally(() => setPending(false));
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
        <span className="text-muted-foreground text-sm">s</span>
        <Button
          type="submit"
          variant="secondary"
          disabled={disabled || pending || draft === null}
        >
          {pending ? "Applying…" : "Apply"}
        </Button>
      </div>
    </form>
  );
}
