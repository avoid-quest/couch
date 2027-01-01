import {
  Button,
  Empty,
  EmptyDescription,
  EmptyHeader,
  Input,
  Confirm,
} from "@avoid.quest/ui";
import { useRef, useState, type SubmitEvent, type RefObject } from "react";

import { answerOf } from "@/api/client";
import { Problem } from "@/components/Problem";
import { ItemMenu, useItemMenu } from "@/components/RowMenu";
import { SettingsRow, SettingsSection } from "@/components/SettingsRow";
import { deviceName } from "@/copy";
import { Advanced } from "@/sections/settings/Advanced";
import { useSessionGate } from "@/session/session-context";
import { language } from "@/time-format";
import { notice } from "@/toasts";

import type { GuideSource } from "../../shared/iptv";

export type GuideRequest = (
  path: string,
  init?: RequestInit
) => Promise<Response>;
type Props = {
  request: GuideRequest;
  sources: GuideSource[];
  connected: boolean;
};
const updated = (at: number | null) =>
  at
    ? `updated ${new Date(at).toLocaleString(language, { dateStyle: "medium", timeStyle: "short" })}`
    : "hasn't loaded yet";
const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;

function Options({
  source,
  disabled,
  nameField,
  onEdit,
  onRemove,
}: {
  source: GuideSource;
  disabled: boolean;
  nameField: RefObject<HTMLInputElement | null>;
  onEdit: () => void;
  onRemove: () => void;
}) {
  const menu = useItemMenu([
    {
      label: "Edit",
      run: () => {
        onEdit();
        nameField.current?.focus();
      },
    },
    { label: "Remove", run: onRemove },
  ]);
  return (
    <ItemMenu
      menu={menu}
      title={source.name}
      disabled={disabled}
      runAfterClose
    />
  );
}

type Added = {
  source?: GuideSource;
  skipped?: { headers: number; duplicates: number };
};
async function tellLeftOut(response: Response) {
  const { source, skipped } = await answerOf<Added>(response).catch(
    (): Added => ({})
  );
  const leftOut = skipped ? skipped.headers + skipped.duplicates : 0;
  if (!source || !skipped || !leftOut) return null;
  const channels = `${leftOut} channel${leftOut === 1 ? "" : "s"}`;
  notice(
    !skipped.duplicates
      ? `Left out ${channels}, protected in a way Couch can't play`
      : !skipped.headers
        ? `Left out ${channels} that came twice`
        : `Left out ${channels}, protected or listed twice`
  );
  return null;
}

export function GuideSources({ request, sources, connected }: Props) {
  const { state, details } = useSessionGate();
  const [editing, setEditing] = useState<GuideSource | null>(null);
  const [removing, setRemoving] = useState<GuideSource | null>(null);
  const [name, setName] = useState("");
  const [playlistUrl, setPlaylistUrl] = useState("");
  const [guideUrl, setGuideUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const nameField = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<{ at: string; reason: unknown } | null>(
    null
  );

  async function mutate(
    path: string,
    method: string,
    at: string,
    value?: unknown
  ) {
    setBusy(true);
    setError(null);
    const problem = await request(path, {
      method,
      body: value === undefined ? undefined : JSON.stringify(value),
    })
      .then((response) => (method === "POST" ? tellLeftOut(response) : null))
      .catch((reason: unknown) => ({ at, reason }));
    setBusy(false);
    setError(problem);
    return !problem;
  }
  const edit = (source: GuideSource | null) => {
    setEditing(source);
    setName(source?.name ?? "");
    setPlaylistUrl("");
    setGuideUrl("");
    setError(null);
  };
  async function save(event?: SubmitEvent, removeGuide = false) {
    event?.preventDefault();
    if (
      await mutate(
        editing ? `sources/${editing.id}` : "sources",
        "POST",
        "form",
        {
          name,
          playlistUrl,
          guideUrl: removeGuide ? null : guideUrl,
        }
      )
    )
      edit(null);
  }
  const disabled = busy || !connected;
  const placeholder = editing ? "Leave blank to keep it" : "https://…";
  return (
    <div className="flex min-w-0 flex-col gap-8">
      <SettingsSection aria-label="Live TV sources">
        {!sources.length && (
          <Empty>
            <EmptyHeader>
              <EmptyDescription>No lists yet.</EmptyDescription>
            </EmptyHeader>
          </Empty>
        )}
        {sources.map((source) => (
          <SettingsRow
            key={source.id}
            label={<span className="break-words">{source.name}</span>}
            description={
              <>
                {[
                  count(source.channelCount, "channel"),
                  count(source.programCount, "program"),
                  updated(source.updatedAt),
                ].join(", ")}
              </>
            }
            problem={
              <Problem
                error={error?.at === source.id ? error.reason : source.error}
              />
            }
          >
            <Button
              variant="secondary"
              disabled={disabled}
              onClick={() =>
                void mutate(`sources/${source.id}/refresh`, "POST", source.id)
              }
            >
              {source.error ? "Try again" : "Refresh"}
            </Button>
            <Options
              source={source}
              disabled={disabled}
              nameField={nameField}
              onEdit={() => edit(source)}
              onRemove={() => setRemoving(source)}
            />
          </SettingsRow>
        ))}
      </SettingsSection>
      <form onSubmit={(event) => void save(event)}>
        <SettingsSection
          title={editing ? `Edit ${editing.name}` : "Add a list"}
          description={`Its address stays on ${deviceName(state?.installationName ?? details?.name)}.`}
        >
          <SettingsRow label="Name" htmlFor="guide-source-name">
            <Input
              ref={nameField}
              id="guide-source-name"
              className="w-full"
              value={name}
              maxLength={100}
              required
              disabled={disabled}
              onChange={(event) => setName(event.target.value)}
            />
          </SettingsRow>
          <SettingsRow
            label="Address of an M3U list"
            htmlFor="guide-playlist-url"
          >
            <Input
              id="guide-playlist-url"
              className="w-full"
              type="password"
              inputMode="url"
              autoComplete="off"
              spellCheck={false}
              autoCapitalize="none"
              value={playlistUrl}
              maxLength={4096}
              required={!editing}
              disabled={disabled}
              onChange={(event) => setPlaylistUrl(event.target.value)}
              placeholder={placeholder}
            />
          </SettingsRow>
          <Advanced>
            <SettingsSection>
              <SettingsRow
                label="Address of its guide"
                htmlFor="guide-xmltv-url"
                description="XMLTV. A channel's tvg-id must be the guide's id for it."
              >
                <Input
                  id="guide-xmltv-url"
                  className="w-full"
                  type="password"
                  inputMode="url"
                  autoComplete="off"
                  spellCheck={false}
                  autoCapitalize="none"
                  value={guideUrl}
                  maxLength={4096}
                  disabled={disabled}
                  onChange={(event) => setGuideUrl(event.target.value)}
                  placeholder={editing ? placeholder : "Optional"}
                />
              </SettingsRow>
            </SettingsSection>
          </Advanced>
          {error?.at === "form" && (
            <Problem what="Couldn't save this list." error={error.reason} />
          )}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={disabled}>
              {busy ? "Saving…" : editing ? "Save" : "Add"}
            </Button>
            {editing?.hasGuide && (
              <Button
                type="button"
                variant="secondary"
                disabled={disabled}
                onClick={() => void save(undefined, true)}
              >
                Remove guide
              </Button>
            )}
            {editing && (
              <Button
                type="button"
                variant="ghost"
                disabled={busy}
                onClick={() => edit(null)}
              >
                Cancel
              </Button>
            )}
          </div>
        </SettingsSection>
      </form>
      <Confirm
        data-tv-local-only
        open={!!removing}
        title={`Remove ${removing?.name}?`}
        description="Its channels leave Live TV."
        verb="Remove"
        destructive
        onCancel={() => setRemoving(null)}
        onConfirm={() => {
          setRemoving(null);
          if (removing)
            void mutate(`sources/${removing.id}`, "DELETE", removing.id);
        }}
      />
    </div>
  );
}
