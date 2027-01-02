import { Button, formatMediaDuration, MediaRow } from "@avoid.quest/ui";
import { ChevronRight } from "lucide-react";
import type { ComponentProps } from "react";

import { PlaybackThumbnail } from "@/components/PlaybackThumbnail";
import { usePlaybackClock } from "@/session/playback-clock";
import type { ClientSessionState } from "@/session/session";

import type { Action } from "../../../shared/protocol";
import { chapterAt, chapterName, hasChapters } from "./player-presentation";
import { SidePanel } from "./SidePanel";

export function ChaptersTool({
  state,
  run,
  open,
  onOpenChange,
  finalFocus,
}: {
  state: ClientSessionState;
  run: (action: Action) => Promise<boolean>;
  open: boolean;
  onOpenChange: (open: boolean) => void;
} & Pick<ComponentProps<typeof SidePanel>, "finalFocus">) {
  const { position } = usePlaybackClock();
  if (!hasChapters(state.player)) return null;
  const { chapters, playbackId } = state.player;
  const now = chapterAt(chapters, position).index;
  return (
    <SidePanel
      title="Chapters"
      open={open}
      onOpenChange={onOpenChange}
      finalFocus={finalFocus}
      initialFocus={() =>
        document.querySelector<HTMLElement>("[data-chapter-now]") ?? true
      }
      trigger={
        <Button
          variant="ghost"
          className="min-w-0 shrink gap-1 px-2 font-normal max-md:hidden"
          title="Chapters"
        >
          <span className="truncate">
            {chapterName(chapters, Math.max(0, now))}
          </span>
          <ChevronRight aria-hidden="true" className="size-4 shrink-0" />
        </Button>
      }
    >
      <ol className="-mx-2.5">
        {chapters.map((chapter, index) => (
          <MediaRow
            key={chapter.startSec}
            className="side-row"
            active={index === now}
            title={chapterName(chapters, index) ?? ""}
            subtitle={formatMediaDuration(chapter.startSec)}
            artwork={
              <span className="grid h-15 w-26.5 place-items-center overflow-hidden rounded-sm bg-white/5">
                <PlaybackThumbnail
                  playbackId={playbackId}
                  second={chapter.startSec + 2}
                  className="max-w-27"
                />
              </span>
            }
            render={
              // oxlint-disable-next-line jsx-a11y/control-has-associated-label -- The row puts its words into it.
              <button
                type="button"
                data-chapter-now={index === now ? "" : undefined}
                onClick={() =>
                  void run({
                    type: "seek",
                    playbackId,
                    position: chapter.startSec,
                  })
                }
              />
            }
          />
        ))}
      </ol>
    </SidePanel>
  );
}
