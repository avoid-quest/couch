import {
  useEffect,
  useEffectEvent,
  useState,
  useSyncExternalStore,
  type ComponentProps,
  type FormEvent,
} from "react";
import { Check } from "lucide-react";
import { Input } from "@avoid.quest/ui";
import { Problem } from "@/components/Problem";
import { SettingsRow } from "@/components/SettingsRow";
import { failed } from "@/toasts";
import { createTypedText } from "./typed-text";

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
  const [typed] = useState(() =>
    createTypedText((error) => failed("Couldn't save the name", error)),
  );
  const { text, isSaved, error } = useSyncExternalStore(typed.subscribe, typed.get);
  const save = (event?: FormEvent) => {
    event?.preventDefault();
    typed.save(value, onSave);
  };
  const leave = useEffectEvent(() => typed.leave(value, onSave));
  useEffect(() => {
    typed.shown();
    return () => leave();
  }, [typed]);
  const problem = `${input.id}-problem`;
  return (
    <SettingsRow
      label={label}
      htmlFor={input.id}
      description={description}
      problem={
        <Problem id={problem} what="Couldn't save the name." error={error} onRetry={() => save()} />
      }
    >
      <form className="relative w-full" onSubmit={save}>
        <Input
          autoComplete="off"
          maxLength={60}
          className="w-full pr-9"
          value={text ?? value}
          disabled={disabled}
          aria-invalid={!!error}
          aria-describedby={error ? problem : undefined}
          onChange={(event) => typed.type(event.target.value)}
          onBlur={() => save()}
          onKeyDown={(event) => {
            if (event.key !== "Escape" || text === null) return;
            event.preventDefault();
            event.stopPropagation();
            typed.undo();
          }}
          {...input}
        />
        <span role="status">
          {isSaved && (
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
