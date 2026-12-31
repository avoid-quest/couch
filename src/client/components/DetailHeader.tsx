import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { BigPicture } from "@/components/BigPicture";
import { ContentLink } from "@/components/ContentLink";
import { Button } from "@avoid.quest/ui";
import { ProgressLine } from "@/components/DurationBar";
import { FROM_START, usePlayOn } from "@/components/PlayOn";
import { PlayButton } from "@/components/PlayButton";
import { SaveToggle } from "@/components/SaveToggle";
import { ItemMenu, useItemMenu, type MenuAction } from "@/components/RowMenu";
import type { ArtShape } from "@/art-shape";
import { metaLine, withoutUrls } from "@/media-caption";
import { formatDuration } from "@/time-format";
import { cn } from "@/lib/utils";
import type { CoverSizes } from "../../shared/media";
import type { PlayOutput } from "../../shared/play-on";

type Verb = { label: string; run: () => void; disabled?: boolean };

/** A header's verbs: on a phone the first takes what the others leave, unless it is a sign alone. */
export const verbRow =
  "flex flex-wrap items-center gap-2 max-md:[&>:first-child:not([data-size=icon])]:flex-1";

/** A synopsis without bare addresses, three lines until More. */
export function Description({ text, className }: { text?: string | null; className?: string }) {
  const shown = withoutUrls(text);
  const [open, setOpen] = useState(false);
  const [long, setLong] = useState(false);
  const body = useRef<HTMLParagraphElement>(null);
  const id = useId();
  // Measured again as its width or font changes (a resize, a rotation, a late font), so More comes and goes with it.
  useLayoutEffect(() => {
    const node = body.current;
    if (!node || open) return;
    const measure = () => setLong(node.scrollHeight > node.clientHeight + 1);
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    measure();
    return () => observer.disconnect();
  }, [shown, open]);
  if (!shown) return null;
  return (
    <div className={cn("grid max-w-[32.5rem] justify-items-start", className)}>
      <p
        ref={body}
        id={id}
        className={cn(
          "whitespace-pre-line text-body break-words text-soft",
          !open && "line-clamp-3",
        )}
      >
        {shown}
      </p>
      {(long || open) && (
        <Button
          variant="ghost"
          aria-expanded={open}
          aria-controls={id}
          className="-ml-2 px-2"
          onClick={() => setOpen((value) => !value)}
        >
          {open ? "Less" : "More"}
        </Button>
      )}
    </div>
  );
}

/**
 * An item's or a collection's page begins with its big picture: the trail, the title, one line ending in its links, how far
 * one got, then the verbs before the synopsis. The first verb one can press is where the page starts.
 */
export function DetailHeader({
  title,
  titleHref,
  meta,
  context,
  description,
  thumbnail,
  images,
  shape = "video",
  fit,
  duration,
  position,
  progress,
  play,
  fromStart,
  next,
  queue,
  save,
  playOn,
  more = [],
  trail,
  children,
}: {
  title: string;
  /** Where pressing the title goes (a station's show searches for it). */
  titleHref?: string;
  meta?: string;
  context?: ReactNode;
  description?: string | null;
  thumbnail?: string;
  images?: CoverSizes;
  shape?: ArtShape;
  /** Logos keep their margins: contain them in the frame. */
  fit?: "contain";
  duration?: number | null;
  position?: number;
  /** Progress the item's own position doesn't give (a broadcast's window), in the progress line's place. */
  progress?: ReactNode;
  /** Play, Continue or Play all; `aria` names what plays when it isn't the title (a station's show). */
  play?: Verb & { aria?: string };
  fromStart?: Omit<Verb, "label">;
  next?: Omit<Verb, "label">;
  queue?: Verb;
  save?: { saved: boolean; run: () => void; disabled?: boolean };
  playOn?: { run: (on: PlayOutput[]) => void; disabled?: boolean; soundOnly?: boolean };
  /** Every other verb (Remove, ordering), in one "…" menu. */
  more?: MenuAction[];
  /** The page's ancestors (ContentBreadcrumb), above the title. */
  trail?: ReactNode;
  children?: ReactNode;
}) {
  const { queueAllowed } = usePlayOn();
  const queueDisabled = queue?.disabled || queueAllowed === false;
  const ways: MenuAction[] = [
    ...(playOn
      ? [
          {
            label: "Play on",
            playOn: playOn.run,
            disabled: playOn.disabled,
            soundOnly: playOn.soundOnly,
          },
        ]
      : []),
    ...(fromStart ? [{ label: FROM_START, ...fromStart }] : []),
    ...(next ? [{ label: "Play next", ...next }] : []),
    ...(queue ? [queue] : []),
  ];
  const rest = useItemMenu(play ? [...ways, ...more] : more);
  // Navigation passes disabled controls by, so the page starts on the first verb you can press.
  const first = [
    !play?.disabled && play && "play",
    !play && !queueDisabled && queue && "queue",
    !save?.disabled && save && "save",
  ].find(Boolean);
  const verbs = !!(play || queue || save || more.length);
  const started = !!position && !!duration;
  const line = metaLine(meta, duration != null && !started && formatDuration(duration));
  return (
    <BigPicture
      low
      data-detail-header
      thumbnail={thumbnail}
      images={images}
      shape={shape}
      logo={fit === "contain"}
      title={title}
      titled={
        titleHref && (
          <ContentLink href={titleHref} className="no-underline hover:underline">
            {title}
          </ContentLink>
        )
      }
      above={trail}
      line={
        (line || context || started || progress) && (
          <div className="grid gap-2">
            <p className="detail-meta">
              {line && <span>{line}</span>}
              {context}
            </p>
            {started ? <ProgressLine position={position} duration={duration} /> : progress}
          </div>
        )
      }
    >
      {verbs && (
        <div data-nav-row className={verbRow}>
          {play ? (
            <PlayButton
              pageFirst={first === "play"}
              title={title}
              what={play.aria}
              label={play.label}
              disabled={play.disabled}
              onPlay={play.run}
              actions={ways}
              besideMenu
            />
          ) : (
            // Nothing to play now, as while a series' last episode plays: what it can still do stands for itself.
            <>
              {queue && (
                <Button
                  data-page-first={first === "queue" || undefined}
                  variant="secondary"
                  disabled={queueDisabled}
                  onClick={queue.run}
                >
                  {queue.label}
                </Button>
              )}
              {next && (
                <Button
                  variant="secondary"
                  disabled={next.disabled || queueAllowed === false}
                  onClick={next.run}
                >
                  Play next
                </Button>
              )}
            </>
          )}
          {save && (
            <SaveToggle
              data-page-first={first === "save" || undefined}
              saved={save.saved}
              disabled={save.disabled}
              onClick={save.run}
            />
          )}
          <ItemMenu variant="secondary" menu={rest} title={title} />
        </div>
      )}
      <Description text={description} />
      {children}
    </BigPicture>
  );
}
