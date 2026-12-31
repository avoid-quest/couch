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
import { Button } from "@avoid.quest/ui";
import { ProgressLine } from "@/components/DurationBar";
import { FROM_START, usePlayOn } from "@/components/PlayOn";
import { PlayButton } from "@/components/PlayButton";
import { ItemMenu, useItemMenu, type MenuAction } from "@/components/RowMenu";
import type { ArtShape } from "@/art-shape";
import { metaLine, withoutUrls } from "@/media-caption";
import { formatDuration } from "@/time-format";
import { cn } from "@/lib/utils";
import type { CoverSizes } from "../../shared/media";
import type { PlayOutput } from "../../shared/play-on";

type Verb = { label: string; run: () => void; disabled?: boolean };

/** A header's verbs: on a phone the primary takes the line, and the verb that starts the next pulls back by its padding
 * so its word or glyph lines up with the title above; a row that starts on a glyph (a channel's Save) pulls it back too.
 * An open menu's focus guards and Play's line about its place stand beside the verbs and don't count. */
export const verbRow =
  "flex flex-wrap items-center gap-2 [&>[data-size=icon-lg]:nth-child(1_of_[data-size])]:-ml-3 max-md:[&>[data-size=lg]:nth-child(1_of_[data-size])]:w-full max-md:[&>[data-size=lg]:nth-child(1_of_[data-size])~[data-size=lg]:nth-child(2_of_[data-size])]:-ml-5 max-md:[&>[data-size=lg]:nth-child(1_of_[data-size])~[data-size=icon-lg]:nth-child(2_of_[data-size])]:-ml-3";

/** Save as a bookmark that fills once saved: one fixed-width toggle, so Saved moves nothing beside it. */
function SaveToggle({
  saved,
  ...props
}: { saved: boolean } & Omit<ComponentProps<typeof Button>, "children">) {
  return (
    <Button
      variant="ghost"
      size="icon-lg"
      aria-label="Save"
      aria-pressed={saved}
      title={saved ? "Remove from Saved" : "Save"}
      {...props}
    >
      <Bookmark aria-hidden="true" className={cn(saved && "fill-current")} />
    </Button>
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
          "whitespace-pre-line text-sm leading-relaxed break-words text-muted-foreground",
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
 * An item or collection page's top, a Stage (Stage.tsx) as Home's hero is: the picture at the right under the header,
 * then at the bottom left the trail, the title at display size, one muted meta line ending in its links ("YouTube,
 * Blender"; its length too until it's started), how far it got as Home's progress line, then one row of verbs before the synopsis: Play or Resume with every other
 * way to play it (PlayButton), and Save, with anything else in one "…" menu. The row is one focus stop per verb, and its first enabled verb is where the page starts.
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
  /** Play, Resume or Play all; `aria` names what plays when it isn't the title (a station's show). */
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
  const rest = useItemMenu(more);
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
    <Stage
      data-detail-header
      thumbnail={thumbnail ?? ""}
      images={images}
      shape={shape}
      fit={fit}
      title={title}
    >
      <div className="grid w-full justify-items-start gap-3">
        {trail}
        <StageTitle title={title}>
          {titleHref ? (
            <ContentLink href={titleHref} className="no-underline hover:underline">
              {title}
            </ContentLink>
          ) : undefined}
        </StageTitle>
      </div>
      {(line || context || started || progress) && (
        <div className="grid w-full justify-items-start gap-2">
          <p className="detail-meta text-base text-muted-foreground">
            {line && <span>{line}</span>}
            {context}
          </p>
          {started ? <ProgressLine position={position} duration={duration} /> : progress}
        </div>
      )}
      {verbs && (
        <div data-nav-row className={cn("mt-1 w-full", verbRow)}>
          {play ? (
            <PlayButton
              pageFirst={first === "play"}
              title={title}
              what={play.aria}
              label={play.label}
              disabled={play.disabled}
              onPlay={play.run}
              actions={[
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
              ]}
            />
          ) : (
            // Nothing to play now, as while a series' last episode plays: what it can still do stands for itself.
            <>
              {queue && (
                <Button
                  data-page-first={first === "queue" || undefined}
                  variant="ghost"
                  size="lg"
                  disabled={queueDisabled}
                  onClick={queue.run}
                >
                  {queue.label}
                </Button>
              )}
              {next && (
                <Button
                  variant="ghost"
                  size="lg"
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
          {/* The page's own "…", always shown: the header is no item that reveals it. */}
          <ItemMenu menu={rest} size="icon-lg" title={title} className="opacity-100" />
        </div>
      )}
      <Description text={description} />
      {children}
    </Stage>
  );
}
