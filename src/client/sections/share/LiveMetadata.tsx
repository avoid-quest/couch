import { useRef, useState } from "react";
import { Pencil } from "lucide-react";
import { Button, Input } from "@avoid.quest/ui";
import { LiveClock } from "@/components/LiveClock";
import { Problem } from "@/components/Problem";
import { errorText } from "@/error-text";
import { useSessionGate } from "@/session/session-context";
import type { LiveMetadata, LiveSource } from "../../../shared/live-input";

const fields = {
  title: { label: "Title", placeholder: "Title, such as Evening at the Loft" },
  description: { label: "Now playing", placeholder: "Now playing" },
};

/** What listeners read of a Live: its title, or what plays in it now. */
export function LiveField({
  of,
  value,
  onChange,
  disabled,
  readOnly,
}: {
  of: keyof LiveMetadata;
  value: LiveMetadata;
  onChange: (value: LiveMetadata) => void;
  disabled?: boolean;
  readOnly?: boolean;
}) {
  const { label, placeholder } = fields[of];
  return (
    <Input
      aria-label={label}
      value={value[of] ?? ""}
      placeholder={placeholder}
      maxLength={200}
      disabled={disabled}
      readOnly={readOnly}
      onChange={(event) => onChange({ ...value, [of]: event.target.value })}
    />
  );
}

/** What was typed, but the title as listeners read it now. */
export const withoutRenaming = (draft: LiveMetadata, sent: LiveMetadata = {}): LiveMetadata => ({
  ...draft,
  title: sent.title,
});

/** A running Live by its title and time, and what plays in it now, to change between sets. Listeners see it at once. */
export function LiveDetails({ source, title }: { source: LiveSource; title: string }) {
  const { connected, command } = useSessionGate();
  const [draft, setDraft] = useState<LiveMetadata>(source.metadata ?? {});
  const [isRenaming, setIsRenaming] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busy = useRef(false);
  const dirty =
    (draft.title?.trim() || "") !== (source.metadata?.title ?? "") ||
    (draft.description?.trim() || "") !== (source.metadata?.description ?? "");
  const field = { value: draft, onChange: setDraft, disabled: !connected, readOnly: pending };
  return (
    <form
      className="grid min-w-0 gap-3"
      onSubmit={async (event) => {
        event.preventDefault();
        if (!connected || busy.current || !dirty) return;
        busy.current = true;
        setPending(true);
        setError(null);
        try {
          await command({
            type: "updateLiveMetadata",
            sourceId: source.id,
            metadata: { title: draft.title ?? "", description: draft.description ?? "" },
          });
          setIsRenaming(false);
        } catch (reason) {
          setError(errorText(reason));
        } finally {
          busy.current = false;
          setPending(false);
        }
      }}
    >
      <div data-share-head className="grid px-1">
        <div className="flex items-center gap-1">
          <h2 title={title} className="line-clamp-2 min-w-0 text-title font-semibold wrap-anywhere">
            {title}
          </h2>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="Change the title"
            title="Change the title"
            aria-expanded={isRenaming}
            // Closed now it would take back a title that is already on its way.
            disabled={pending}
            onClick={() => {
              // A title somebody gave up on must not go out with the next Update.
              if (isRenaming) setDraft((now) => withoutRenaming(now, source.metadata));
              setIsRenaming(!isRenaming);
            }}
          >
            <Pencil aria-hidden="true" />
          </Button>
        </div>
        <p className="text-meta text-muted-foreground">
          <LiveClock startedAt={source.startedAt} />
        </p>
      </div>
      {isRenaming && <LiveField of="title" {...field} />}
      <div className="flex items-center gap-2">
        <LiveField of="description" {...field} />
        <Button
          type="submit"
          variant="secondary"
          disabled={!connected || !dirty}
          aria-disabled={pending || undefined}
          aria-busy={pending || undefined}
        >
          Update
        </Button>
      </div>
      <Problem className="px-1" error={error} />
    </form>
  );
}
