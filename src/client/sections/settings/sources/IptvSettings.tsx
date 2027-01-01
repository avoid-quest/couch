import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef } from "react";

import { iptvRequest, iptvSourcesQuery } from "@/api/iptv";
import { GuideSources, type GuideRequest } from "@/components/GuideSources";
import { SettingsRowsSkeleton } from "@/components/LoadingMedia";
import { DidntLoad } from "@/components/Problem";
import type { SourceSettingsProps } from "@/components/sourceTypes";

export function IptvSettings({
  credentials,
  connected,
  canManage,
}: SourceSettingsProps) {
  const queryClient = useQueryClient();
  const page = useQuery({
    ...iptvSourcesQuery(credentials ?? { origin: "", token: "" }),
    enabled: !!credentials && connected && canManage,
  });
  const cancellation = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    cancellation.current = controller;
    return () => controller.abort();
  }, [credentials, connected, canManage]);
  const request = useCallback<GuideRequest>(
    async (path, init = {}) => {
      if (!credentials) throw new Error("Couldn't update Live TV.");
      const signal = AbortSignal.any([
        ...(init.signal ? [init.signal] : []),
        ...(cancellation.current ? [cancellation.current.signal] : []),
      ]);
      const response = await iptvRequest(credentials, path, {
        ...init,
        signal,
      });
      if (init.method)
        await queryClient.invalidateQueries({ queryKey: ["iptv"] });
      return response;
    },
    [credentials, queryClient]
  );

  return (
    <div className="flex min-w-0 flex-col gap-8" data-tv-local-only>
      {page.error && (
        <DidntLoad
          title="Your channel lists didn't load"
          error={page.error}
          onRetry={page.refetch}
        />
      )}
      {credentials && connected && canManage && page.isPending && (
        <SettingsRowsSkeleton />
      )}
      {credentials && page.data && (
        <GuideSources
          connected={connected && canManage}
          request={request}
          sources={page.data.sources}
        />
      )}
    </div>
  );
}
