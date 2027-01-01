import { Button, Input } from "@avoid.quest/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { X } from "lucide-react";
import { useState, type SubmitEvent, type ReactNode } from "react";

import { unpaired } from "@/api/client";
import { addHidden, hiddenQuery, removeHidden } from "@/api/hidden";
import { DidntLoad, NotSaved, Problem } from "@/components/Problem";
import { SettingsRow, SettingsSection } from "@/components/SettingsRow";
import type { SourceSettingsProps } from "@/components/sourceTypes";

import type { HiddenRule } from "../../../../shared/hidden";
import { providerNames } from "../../../../shared/providers";
import { Advanced } from "../Advanced";

const sourceOf = (rule: HiddenRule) =>
  Object.entries(providerNames).find(
    ([id]) => id === rule.value.split(":", 1)[0]
  )?.[1];

export function HiddenSettings({
  credentials,
  connected,
  advanced,
}: Pick<SourceSettingsProps, "credentials" | "connected"> & {
  advanced?: ReactNode;
}) {
  const client = useQueryClient();
  const available = connected && !!credentials;
  const couch = credentials ?? unpaired;
  const query = hiddenQuery(couch);
  const rules = useQuery({ ...query, enabled: available });
  const [word, setWord] = useState("");
  const refresh = () => client.invalidateQueries({ queryKey: query.queryKey });
  const add = useMutation({
    mutationFn: (value: string) =>
      addHidden(couch, { kind: "word", value, label: value }),
    onSuccess: () => {
      setWord("");
      return refresh();
    },
  });
  const remove = useMutation({
    mutationFn: (id: string) => removeHidden(couch, id),
    onSettled: refresh,
  });
  const pending = add.isPending || remove.isPending;

  function submit(event: SubmitEvent) {
    event.preventDefault();
    if (available && word.trim() && !pending) add.mutate(word.trim());
  }

  const words = rules.data?.rules.filter((rule) => rule.kind === "word") ?? [];
  const items = rules.data?.rules.filter((rule) => rule.kind !== "word") ?? [];
  const notRemoved = (list: HiddenRule[]) =>
    list.some((rule) => rule.id === remove.variables) && (
      <NotSaved what="Couldn't remove this." save={remove} />
    );
  return (
    <>
      <SettingsSection>
        <SettingsRow
          label="Hide titles with these words"
          htmlFor="hidden-word"
          description="From Search and every source, for everyone."
          problem={
            add.error ? (
              <Problem
                id="hidden-word-problem"
                what="Couldn't hide this."
                error={add.error}
              />
            ) : (
              notRemoved(words)
            )
          }
        >
          <form className="flex w-full items-center gap-2" onSubmit={submit}>
            <Input
              id="hidden-word"
              className="min-w-0 flex-1"
              placeholder="A word or name"
              autoComplete="off"
              maxLength={100}
              value={word}
              onChange={(event) => setWord(event.target.value)}
              disabled={!available || pending}
              aria-invalid={add.isError}
              aria-describedby={add.isError ? "hidden-word-problem" : undefined}
            />
            <Button
              type="submit"
              variant="secondary"
              disabled={!available || pending || !word.trim()}
            >
              Add
            </Button>
          </form>
        </SettingsRow>
        {words.length > 0 && (
          <ul className="flex flex-wrap gap-2">
            {words.map((rule) => (
              <li key={rule.id} className="min-w-0">
                <Button
                  variant="secondary"
                  className="max-w-full"
                  aria-label={`Remove ${rule.label}`}
                  disabled={!available || pending}
                  onClick={() => remove.mutate(rule.id)}
                >
                  <span className="truncate">{rule.label}</span>
                  <X aria-hidden="true" />
                </Button>
              </li>
            ))}
          </ul>
        )}
        {rules.error && (
          <DidntLoad
            title="What's hidden didn't load"
            error={rules.error}
            onRetry={rules.refetch}
          />
        )}
      </SettingsSection>
      {(items.length > 0 || advanced) && (
        <Advanced>
          {advanced}
          {items.length > 0 && (
            <SettingsSection
              title="Hidden items"
              description="Hidden for everyone, from an item's menu."
            >
              {items.map((rule) => (
                <SettingsRow
                  key={rule.id}
                  label={rule.label}
                  description={sourceOf(rule)}
                  problem={notRemoved([rule])}
                >
                  <Button
                    variant="secondary"
                    aria-label={`Show ${rule.label} again`}
                    disabled={!available || pending}
                    onClick={() => remove.mutate(rule.id)}
                  >
                    Show again
                  </Button>
                </SettingsRow>
              ))}
            </SettingsSection>
          )}
        </Advanced>
      )}
    </>
  );
}
