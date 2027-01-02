import { Button, Spinner } from "@avoid.quest/ui";
import { AudioLines, X } from "lucide-react";
import { createPortal } from "react-dom";

import type { ApiCredentials } from "@/api/client";
import { Problem } from "@/components/Problem";

import { IdentifiedSongItem } from "./IdentifiedSongItem";
import { useIdentifySong } from "./useIdentifySong";

export function IdentifySong({
  credentials,
  playbackId,
  connected,
  controls,
}: {
  credentials: ApiCredentials;
  playbackId: string;
  connected: boolean;
  controls: HTMLElement | null;
}) {
  const {
    identify,
    cancel,
    clear,
    pending,
    result,
    error,
    trigger,
    cancelControl,
  } = useIdentifySong({ credentials, playbackId, connected });
  return (
    <>
      {controls &&
        createPortal(
          <div
            data-identify-song-controls
            className="flex items-center gap-0.5"
          >
            <Button
              ref={trigger}
              variant="ghost"
              size="icon"
              aria-label={pending ? "Identifying…" : "Identify song"}
              title="Identify song"
              disabled={!connected || pending}
              onClick={() => void identify()}
            >
              {pending ? (
                <Spinner
                  aria-hidden="true"
                  role="presentation"
                  // oxlint-disable-next-line shadcn/no-restyle -- Less motion stills it; kit's keeps turning.
                  className="motion-reduce:animate-none"
                />
              ) : (
                <AudioLines aria-hidden="true" />
              )}
            </Button>
            {pending && (
              <Button ref={cancelControl} variant="ghost" onClick={cancel}>
                Cancel
              </Button>
            )}
          </div>,
          controls
        )}
      {(pending || result || error) && (
        <div
          data-identify-song
          className="my-3 grid max-w-md min-w-0 gap-2 text-sm text-pretty"
          aria-busy={pending}
        >
          <div
            className={
              result?.track ? "sr-only" : "flex min-w-0 items-center gap-3"
            }
          >
            <div className="min-w-0 flex-1">
              <output className="block" aria-live="polite" aria-atomic="true">
                {pending && (
                  <span className="text-muted-foreground block">
                    Identifying…
                  </span>
                )}
                {result &&
                  (result.track
                    ? `${result.track.title}${result.track.artist ? `, ${result.track.artist}` : ""}`
                    : "No song identified. Try another moment.")}
              </output>
              <Problem error={error} />
            </div>
            {(error || (result && !result.track)) && (
              <Button
                variant="ghost"
                size="icon"
                aria-label="Clear result"
                title="Clear result"
                onClick={clear}
              >
                <X aria-hidden="true" />
              </Button>
            )}
          </div>
          {result?.track && (
            <IdentifiedSongItem entry={result} onDismiss={clear} />
          )}
        </div>
      )}
    </>
  );
}
