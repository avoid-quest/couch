import { Input } from "@avoid.quest/ui";
import { Check } from "lucide-react";
import {
  useEffect,
  useEffectEvent,
  useSyncExternalStore,
  type ComponentProps,
  type SubmitEvent,
} from "react";

import { Problem } from "@/components/Problem";
import { SettingsRow } from "@/components/SettingsRow";
import { useOnce } from "@/once";
import { failed } from "@/toasts";

import { createTypedText } from "./typed-text";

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
  const typed = useOnce(() =>
    createTypedText((reason) => failed("Couldn't save the name", reason))
  );
  const { text, isSaved, error } = useSyncExternalStore(
    typed.subscribe,
    typed.get
  );
  const save = (event?: SubmitEvent) => {
    event?.preventDefault();
    typed.save(value, onSave);
  };
  const leave = useEffectEvent(() => typed.leave(value, onSave));
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- What is still typed when the field goes is saved.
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
        <Problem
          id={problem}
          what="Couldn't save the name."
          error={error}
          onRetry={() => save()}
        />
      }
    >
      <form className="relative w-full" onSubmit={save}>
        <Input
          autoComplete="off"
          maxLength={60}
          // oxlint-disable-next-line shadcn/no-restyle -- The check that says it is saved stands there.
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
        <output>
          {isSaved && (
            <>
              <Check
                aria-hidden="true"
                className="text-muted-foreground absolute top-1/2 right-3 size-4 -translate-y-1/2"
              />
              <span className="sr-only">Saved</span>
            </>
          )}
        </output>
      </form>
    </SettingsRow>
  );
}
