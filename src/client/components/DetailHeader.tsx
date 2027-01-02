import { Button, formatMediaDuration } from "@avoid.quest/ui";
import { Predicate } from "effect";
import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";

import type { ArtShape } from "@/art-shape";
import { BigPicture } from "@/components/BigPicture";
import { ContentLink } from "@/components/ContentLink";
import { ProgressLine } from "@/components/DurationBar";
import { PlayButton } from "@/components/PlayButton";
import { FROM_START, usePlayOn } from "@/components/PlayOn";
import { ItemMenu, useItemMenu, type MenuAction } from "@/components/RowMenu";
import { SaveToggle } from "@/components/SaveToggle";
import { cn } from "@/lib/utils";
import { metaLine, withoutUrls } from "@/media-caption";

import type { CoverSizes } from "../../shared/media";
import type { PlayOutput } from "../../shared/play-on";

type Verb = { label: string; run: () => void; disabled?: boolean };

export const verbRow = "verbs";

export function Description({
  text,
  className,
}: {
  text?: string | null;
  className?: string;
}) {
  const shown = withoutUrls(text);
  const [open, setOpen] = useState(false);
  const [long, setLong] = useState(false);
  const body = useRef<HTMLParagraphElement>(null);
  const id = useId();
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- Only the page knows whether the text is cut.
  useLayoutEffect(() => {
    const node = body.current;
    if (!node || open) return;
    const measure = () => setLong(node.scrollHeight > node.clientHeight + 1);
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    measure();
    return () => observer.disconnect();
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Another text can be as high and still be cut.
  }, [shown, open]);
  if (!shown) return null;
  return (
    <div className={cn("grid max-w-130 justify-items-start", className)}>
      <p
        ref={body}
        id={id}
        className={cn(
          "text-body text-soft break-words whitespace-pre-line",
          !open && "line-clamp-3"
        )}
      >
        {shown}
      </p>
      {(long || open) && (
        <Button
          variant="ghost"
          ends="tight"
          aria-expanded={open}
          aria-controls={id}
          className="-ml-2"
          onClick={() => setOpen((value) => !value)}
        >
          {open ? "Less" : "More"}
        </Button>
      )}
    </div>
  );
}

type PlayOnAction = {
  run: (on: PlayOutput[]) => void;
  disabled?: boolean;
  soundOnly?: boolean;
};

type SaveAction = { saved: boolean; run: () => void; disabled?: boolean };

const playWays = ({
  playOn,
  fromStart,
  next,
  queue,
}: {
  playOn?: PlayOnAction;
  fromStart?: Omit<Verb, "label">;
  next?: Omit<Verb, "label">;
  queue?: Verb;
}): MenuAction[] => [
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

const firstVerbKey = ({
  play,
  queue,
  queueDisabled,
  save,
}: {
  play?: Verb;
  queue?: Verb;
  queueDisabled: boolean;
  save?: SaveAction;
}) => {
  if (play && !play.disabled) return "play";
  if (!play && queue && !queueDisabled) return "queue";
  return save && !save.disabled ? "save" : undefined;
};

function DetailVerbs({
  title,
  play,
  fromStart,
  next,
  queue,
  save,
  playOn,
  more,
}: {
  title: string;
  play?: Verb & { aria?: string };
  fromStart?: Omit<Verb, "label">;
  next?: Omit<Verb, "label">;
  queue?: Verb;
  save?: SaveAction;
  playOn?: PlayOnAction;
  more: MenuAction[];
}) {
  const { queueAllowed } = usePlayOn();
  const rest = useItemMenu(more);
  if (!(play || queue || save || more.length)) return null;
  const queueDisabled = queue?.disabled || queueAllowed === false;
  const ways = playWays({ playOn, fromStart, next, queue });
  const first = firstVerbKey({ play, queue, queueDisabled, save });
  return (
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
        />
      ) : (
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
  );
}

export function DetailHeader({
  title,
  titleHref,
  meta,
  context,
  description,
  thumbnail,
  images,
  shape = "video",
  logo,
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
  titleHref?: string;
  meta?: string;
  context?: ReactNode;
  description?: string | null;
  thumbnail?: string;
  images?: CoverSizes;
  shape?: ArtShape;
  logo?: boolean;
  duration?: number | null;
  position?: number;
  progress?: ReactNode;
  play?: Verb & { aria?: string };
  fromStart?: Omit<Verb, "label">;
  next?: Omit<Verb, "label">;
  queue?: Verb;
  save?: SaveAction;
  playOn?: PlayOnAction;
  more?: MenuAction[];
  trail?: ReactNode;
  children?: ReactNode;
}) {
  const started = !!position && !!duration;
  const line = metaLine(
    meta,
    Predicate.isNotNullish(duration) &&
      !started &&
      formatMediaDuration(duration)
  );
  return (
    <BigPicture
      low
      data-detail-header
      thumbnail={thumbnail}
      images={images}
      shape={shape}
      logo={logo}
      title={title}
      titled={
        titleHref && (
          <ContentLink
            href={titleHref}
            className="no-underline hover:underline"
          >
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
            {started ? (
              <ProgressLine position={position} duration={duration} />
            ) : (
              progress
            )}
          </div>
        )
      }
    >
      <DetailVerbs
        title={title}
        play={play}
        fromStart={fromStart}
        next={next}
        queue={queue}
        save={save}
        playOn={playOn}
        more={more}
      />
      <Description text={description} />
      {children}
    </BigPicture>
  );
}
