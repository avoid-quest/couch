import { Button, Input, Spinner } from "@avoid.quest/ui";
import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Problem } from "@/components/Problem";
import { SettingsRow, SettingsSection } from "@/components/SettingsRow";
import { ADMIN_ONLY } from "@/copy";
import { apiSend } from "@/api/client";
import { streamingCommunityQuery } from "@/api/settings";
import {
  streamingCommunityOrigin,
  validStreamingCommunityOrigin,
} from "../../../../shared/streamingcommunity";
import type { SourceCredentials, SourceSettingsProps } from "@/components/sourceTypes";

const empty: SourceCredentials = { origin: "", token: "" };

export function StreamingCommunitySettings({
  credentials,
  connected,
  canManage,
}: SourceSettingsProps) {
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<string | null>(null);
  const available = connected && canManage && !!credentials;
  const page = useQuery({ ...streamingCommunityQuery(credentials ?? empty), enabled: available });
  const site = draft ?? page.data?.origin ?? "";
  const saving = useMutation({
    mutationFn: (origin: string) =>
      apiSend<{ origin: string }>(credentials!, "/api/settings/streamingcommunity", { origin }),
    onSuccess: (value) => {
      queryClient.setQueryData(streamingCommunityQuery(credentials!).queryKey, value);
      setDraft(null);
    },
  });
  const pending = saving.isPending;
  const value = site.trim().replace(/\/$/, "");

  function save(event: FormEvent) {
    event.preventDefault();
    if (credentials && available && page.data && !pending) saving.mutate(value);
  }

  return (
    <SettingsSection
      aria-label="StreamingCommunity settings"
      description="Couch follows the site when it moves. An address saved here is used while it works."
      data-tv-local-only
    >
      {available && page.isPending && (
        <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
          <Spinner />
          Loading…
        </p>
      )}
      {canManage ? (
        <SettingsRow
          label="Site address"
          htmlFor="streamingcommunity-origin"
          problem={
            saving.error ? (
              <Problem
                id="streamingcommunity-origin-problem"
                what="Couldn't save the address."
                error={saving.error}
              />
            ) : (
              <Problem what="The address didn't load." error={page.error} onRetry={page.refetch} />
            )
          }
        >
          <form className="flex w-full flex-wrap items-center gap-2" onSubmit={save}>
            <Input
              autoComplete="off"
              className="min-w-0 flex-1"
              disabled={!available || page.isFetching || pending}
              id="streamingcommunity-origin"
              maxLength={254}
              onChange={(event) => setDraft(event.target.value)}
              placeholder={streamingCommunityOrigin}
              spellCheck={false}
              type="url"
              value={site}
              aria-invalid={saving.isError}
              aria-describedby={saving.isError ? "streamingcommunity-origin-problem" : undefined}
            />
            <Button
              type="submit"
              variant="outline"
              disabled={
                !available ||
                page.isFetching ||
                pending ||
                value === page.data?.origin ||
                !validStreamingCommunityOrigin(value)
              }
            >
              {pending ? "Saving…" : "Save"}
            </Button>
          </form>
        </SettingsRow>
      ) : (
        <SettingsRow label="Site address" description={ADMIN_ONLY} />
      )}
    </SettingsSection>
  );
}
