import { Bookmark } from "lucide-react";
import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";
import { Stage, StageTitle } from "@/components/Stage";
import { ContentLink } from "@/components/ContentLink";
import { Button } from "@/components/ui/button";
import { ProgressLine } from "@/components/DurationBar";
import { PlayPill, usePlayOn } from "@/components/PlayOn";
import { ItemMenu, useItemMenu, type MenuAction } from "@/components/RowMenu";
import { Level, useLevel } from "@/components/Level";
import { playbackStatus } from "@/playback-status";
import { useOptionalSessionGate } from "@/session/session-context";
import type { ArtShape } from "@/art-shape";
import { metaLine, withoutUrls } from "@/media-caption";
import { formatDuration } from "@/time-format";
import { cn } from "@/lib/utils";
import type { PlayOn } from "../../shared/protocol";

type Verb = { label: string; run: () => void; disabled?: boolean };

/**
 * A header's verbs: on a phone the primary takes the line (Play with where it plays beside it), and the verb that starts
 * the next pulls back by its padding so its word or glyph lines up with the title above; a row that starts on a glyph (a
 * channel's Save) pulls it back too.
 */
export const verbRow =
  "flex flex-wrap items-center gap-2 [&>[data-size=icon-lg]:first-child]:-ml-3 max-md:[&>[data-size=lg]:first-child]:w-full max-md:[&>[data-size=lg]:first-child+[data-size=lg]]:-ml-5 max-md:[&>[data-size=lg]:first-child+[data-size=icon-lg]]:-ml-3 max-md:[&>[data-play-pill]:first-child]:w-full max-md:[&>[data-play-pill]:first-child>:first-child]:flex-1 max-md:[&>[data-play-pill]:first-child+[data-size=icon-lg]]:-ml-3";

/** Save as a bookmark that fills once saved: one fixed-width toggle, so Saved moves nothing beside it. */
export function SaveToggle({
  saved,
  ...props
}: { saved: boolean } & Omit<ComponentProps<typeof Button>, "children">) {
  return (
    <Button
      variant="ghost"
      size="icon-lg"
      aria-label="Save"
      aria-pressed={saved}
      title={saved ? "Saved" : "Save"}
      {...props}
    >
      <Bookmark aria-hidden="true" className={cn(saved && "fill-current")} />
    </Button>
  );
}

/**
 * In Play's place while the item is what the player in view plays: its state ("Playing", "Paused", "Loading…") with the
 * level, since pressing Play again would only start it over. The player holds its transport; Play on… stays in the "…".
 */
export function PlayingState({ level }: { level: "moving" | "flat" }) {
  const session = useOptionalSessionGate();
  return (
    <span
      role="status"
      className="inline-flex h-control-lg items-center gap-2 pr-3 text-body font-medium"
    >
      {/* Flat bars would read as a "…": the level shows only while sound comes out. */}
      {level === "moving" && <Level moving />}
      {session ? playbackStatus(session.state, session.connected).label : "Playing"}
    </span>
  );
}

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
    <div className={cn("grid max-w-prose justify-items-start", className)}>
      <p
        ref={body}
        id={id}
        className={cn(
          "whitespace-pre-line text-body break-words text-muted-foreground",
          !open && "line-clamp-3",
        )}
      >
        {shown}
      </p>
      {(long || open) && (
        <Button
          variant="ghost"
          size="sm"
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
 * An item or collection page's top, a Stage (Stage.tsx): the trail, then beside the picture the title at display size, one muted meta line ending in its links ("YouTube,
 * Blender"; its length too until it's started), how far it got as Home's progress line, then one row of verbs before
 * the synopsis: Play (or Resume) with where it plays, Save, and one "…" menu with the rest (From start, Queue, Play
 * next, its page). The row is one focus stop per verb, and its first enabled verb is where the page starts.
 */
export function DetailHeader({
  title,
  titleHref,
  meta,
  context,
  description,
  thumbnail,
  shape = "video",
  fit,
  duration,
  position,
  progress,
  play,
  fromStart,
  queue,
  save,
  playOn,
  next,
  more = [],
  trail,
  source,
  children,
}: {
  title: string;
  /** Where pressing the title goes (a station's show searches for it). */
  titleHref?: string;
  meta?: string;
  context?: ReactNode;
  description?: string | null;
  thumbnail?: string;
  shape?: ArtShape;
  /** Logos keep their margins: contain them in the frame. */
  fit?: "contain";
  duration?: number | null;
  position?: number;
  /** Progress the item's own position doesn't give (a broadcast's window), in the progress line's place. */
  progress?: ReactNode;
  /** Play, Resume or Play all; `aria` names what plays when it isn't the title (a station's show). */
  play?: Verb & { aria?: string };
  fromStart?: Verb;
  queue?: Verb;
  save?: { saved: boolean; run: () => void; disabled?: boolean };
  playOn?: { run: (on: PlayOn) => unknown; disabled?: boolean; audioOnly?: boolean };
  /** What a series' Play starts, said under it when its label doesn't name it. */
  next?: string;
  /** Every other verb (Play next, Remove, ordering), in the "…" menu after From start and Queue. */
  more?: MenuAction[];
  /** The page's ancestors (ContentBreadcrumb), above the title. */
  trail?: ReactNode;
  /** Its addresses, as its tile's: while it is what the player in view plays, its state stands in Play's place. */
  source?: string | readonly (string | undefined)[];
  children?: ReactNode;
}) {
  const { on } = usePlayOn();
  const level = useLevel(source);
  // The Stage holds its main verb with where it plays and Save; the "…" holds the rest, the play verbs first, Play on…
  // among them as well as in the pill.
  const rest = useItemMenu([
    ...(fromStart ? [{ ...fromStart, group: "play" }] : []),
    ...(queue ? [{ ...queue, group: "play" }] : []),
    ...(play && playOn
      ? [
          {
            label: "Play on",
            group: "play",
            disabled: play.disabled || playOn.disabled,
            thumbnail,
            audioOnly: playOn.audioOnly,
            verb: position && duration ? "Resume" : undefined,
            playOn: playOn.run,
          },
        ]
      : []),
    ...more,
  ]);
  // Navigation passes disabled controls by, so the page starts on the first verb you can press.
  const first = [
    !play?.disabled && play && !level && "play",
    !save?.disabled && save && "save",
  ].find(Boolean);
  const verbs = !!(play || fromStart || queue || save || playOn || more.length);
  const started = !!position && !!duration;
  const line = metaLine(meta, duration != null && !started && formatDuration(duration));
  return (
    <Stage
      data-detail-header
      thumbnail={thumbnail ?? ""}
      shape={shape}
      fit={fit}
      title={title}
      trail={trail}
    >
      <StageTitle title={title}>
        {titleHref ? <ContentLink href={titleHref}>{title}</ContentLink> : undefined}
      </StageTitle>
      {(line || context || started || progress) && (
        <div className="-mt-1.5 grid w-full justify-items-start gap-2">
          <p className="detail-meta text-body text-muted-foreground">
            {line && <span>{line}</span>}
            {context}
          </p>
          {started ? <ProgressLine position={position} duration={duration} /> : progress}
        </div>
      )}
      {verbs && (
        <div data-nav-row className={cn("my-1 w-full", verbRow)}>
          {play && level && <PlayingState level={level} />}
          {play && !level && (
            <PlayPill
              data-page-first={first === "play" || undefined}
              size="lg"
              label={play.label}
              aria-label={on(`${play.label} ${play.aria ?? title}`)}
              title={title}
              thumbnail={thumbnail}
              verb={started ? "Resume" : undefined}
              audioOnly={playOn?.audioOnly}
              disabled={play.disabled}
              onClick={play.run}
              playOn={playOn?.run}
              playOnDisabled={playOn?.disabled}
            />
          )}
          {save && (
            <SaveToggle
              data-page-first={first === "save" || undefined}
              saved={save.saved}
              disabled={save.disabled}
              onClick={save.run}
            />
          )}
          {/* The page's own "…", always shown: the header is no item that reveals it. */}
          <ItemMenu menu={rest} size="icon-lg" title={title} className="opacity-100" />
        </div>
      )}
      {play && next && next !== title && (
        <p className="-mt-1 text-meta text-muted-foreground">{next}</p>
      )}
      <Description text={description} />
      {children}
    </Stage>
  );
}
