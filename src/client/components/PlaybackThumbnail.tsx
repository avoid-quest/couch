import { previewAt, type PreviewStoryboard } from "@avoid.quest/sources";
import { PreviewPicture } from "@avoid.quest/ui/video";
import { skipToken, useQuery } from "@tanstack/react-query";
import { useContext, useLayoutEffect, useState } from "react";

import { ApiError, apiFetch, apiJson } from "@/api/client";
import { SessionGateContext } from "@/session/gate-context";

function useAddress(sheet: Blob | null | undefined) {
  const [read, setRead] = useState<{ sheet: Blob; url: string }>();
  useLayoutEffect(() => {
    if (!sheet) return;
    const url = URL.createObjectURL(sheet);
    setRead({ sheet, url });
    return () => URL.revokeObjectURL(url);
  }, [sheet]);
  return read?.sheet === sheet ? read?.url : undefined;
}

export function PlaybackThumbnail({
  playbackId,
  second,
  className,
}: {
  playbackId: string;
  second: number;
  className?: string;
}) {
  const credentials = useContext(SessionGateContext)?.credentials;
  const path = `/api/playback-preview?playbackId=${encodeURIComponent(playbackId)}`;
  const { data: preview } = useQuery({
    queryKey: ["playback-preview", playbackId],
    queryFn: credentials
      ? async ({ signal }) =>
          (await apiJson<PreviewStoryboard | undefined>(credentials, path, {
            signal,
          })) ?? null
      : skipToken,
    staleTime: (query) => (query.state.data === null ? 30_000 : Infinity),
    retry: false,
  });
  const frame = previewAt(preview ?? undefined, second);
  const { data: sheet } = useQuery({
    queryKey: ["playback-preview", playbackId, frame?.url],
    queryFn:
      credentials && frame
        ? async ({ signal }) => {
            const response = await apiFetch(
              credentials,
              `${path}&image=${frame.url}`,
              {
                signal,
              }
            );
            return response.status === 204 ? null : response.blob();
          }
        : skipToken,
    staleTime: Infinity,
    gcTime: 30_000,
    retry: (tries, error) =>
      tries < 2 && (!(error instanceof ApiError) || error.status === 503),
  });
  const url = useAddress(sheet);
  if (!frame || !url) return null;
  return <PreviewPicture className={className} frame={{ ...frame, url }} />;
}
