import { useContext, useLayoutEffect, useState } from "react";
import { skipToken, useQuery } from "@tanstack/react-query";
import { PreviewPicture } from "@avoid.quest/ui/video";
import { ApiError, apiFetch, apiJson } from "@/api/client";
import { SessionGateContext } from "@/session/gate-context";
import { previewAt, type PlaybackPreview } from "../../shared/playback-preview";

/** The sheet for as long as it shows here. */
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

/** The picture of a second of what plays, once there is one. Its sheets come through Core, which knows the site's address. */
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
          (await apiJson<PlaybackPreview | undefined>(credentials, path, { signal })) ?? null
      : skipToken,
    // A site that has none yet may have some soon.
    staleTime: (query) => (query.state.data === null ? 30_000 : Infinity),
    retry: false,
  });
  const frame = preview ? previewAt(preview, second) : null;
  const { data: sheet } = useQuery({
    queryKey: ["playback-preview", playbackId, frame?.image],
    queryFn:
      credentials && frame
        ? async ({ signal }) => {
            const response = await apiFetch(credentials, `${path}&image=${frame.image}`, {
              signal,
            });
            return response.status === 204 ? null : response.blob();
          }
        : skipToken,
    staleTime: Infinity,
    // A film has dozens: they stay for the next look at the timeline, not for the whole film.
    gcTime: 30_000,
    retry: (tries, error) => tries < 2 && (!(error instanceof ApiError) || error.status === 503),
  });
  const url = useAddress(sheet);
  if (!frame || !url) return null;
  const { width, height, coords } = frame;
  return <PreviewPicture className={className} frame={{ url, width, height, ...coords }} />;
}
