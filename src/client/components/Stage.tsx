import type { ComponentProps, CSSProperties, ReactNode } from "react";
import type { ArtShape } from "@/art-shape";
import { cn } from "@/lib/utils";
import { MediaArtwork, useArtRatio } from "./MediaArtwork";
import { useArtwork } from "./AmbientLight";

/** Each kind's shape, as width over height, until the picture's own is known. */
export const shapeRatio: Record<ArtShape, number> = {
  video: 16 / 9,
  poster: 2 / 3,
  square: 1,
  round: 1,
};
/** A picture this much wider than tall is wide: on a phone it spans the column. */
const wideRatio = 1.3;
const vector = (src: string | undefined) => /\.svg(\?|#|$)/i.test(src ?? "");

/**
 * The top of every Details page (docs/design.md, Stage). The trail runs above; the title and its verbs stand at the
 * left and the picture whole at the right, its top level with the title's, at its own shape: an `object` (a frame, a
 * cover, a poster, an avatar, a logo on its own ground) with its corner, a `mark` (a logo on nothing: a vector,
 * see-through edges) without one. A wide frame is shown whole too, never as a backdrop, so a thumbnail's own lettering
 * never ghosts beside the title. Without a picture the copy stands alone: the title is already set large, so no cover
 * repeats it. `onPicture` makes the picture a pointer target, never a focus stop of its own.
 */
export function Stage({
  thumbnail,
  shape,
  fit,
  title,
  label,
  trail,
  className,
  onPicture,
  children,
  ...props
}: {
  thumbnail?: string;
  shape: ArtShape;
  /** Logos keep their margins: they stand whole, never bleed. */
  fit?: "contain";
  /** For the missing-artwork cover. */
  title: string;
  label?: string;
  /** The page's ancestors (ContentBreadcrumb), over the copy and the picture. */
  trail?: ReactNode;
  className?: string;
  onPicture?: () => void;
  children: ReactNode;
} & Omit<ComponentProps<"section">, "title" | "children">) {
  const art = useArtwork(thumbnail);
  const [picture, naturalRatio] = useArtRatio(thumbnail, shapeRatio[shape]);
  const ratio = shape === "round" ? 1 : naturalRatio;
  const form = shape !== "round" && (vector(thumbnail) || art?.clear) ? "mark" : "object";
  const wide = fit !== "contain" && shape !== "round" && ratio >= wideRatio;
  return (
    <header
      {...props}
      data-stage="details"
      data-form={thumbnail ? form : undefined}
      aria-label={label}
      className={cn("stage", className)}
      style={{ "--art-ratio": ratio } as CSSProperties}
    >
      {trail && <div className="stage-trail">{trail}</div>}
      {thumbnail && (
        <div
          ref={picture}
          aria-hidden="true"
          data-stage-picture
          data-detail-art
          data-shape={shape}
          data-wide={wide || undefined}
          onClick={onPicture}
          className={cn("stage-picture", onPicture && "cursor-pointer")}
        >
          <MediaArtwork
            bare
            priority
            thumbnail={thumbnail}
            title={title}
            className="stage-object"
          />
        </div>
      )}
      <div className="stage-copy">{children}</div>
    </header>
  );
}

/**
 * How long a title is, which sets its size (index.css, .display-title): a short one runs large, a long one steps down a
 * size and wraps to more lines, at the same width, so every title reads in one voice and is set whole, never clipped.
 */
export const titleLength = (title: string) =>
  title.length > 44 ? "xlong" : title.length > 26 ? "long" : title.length > 14 ? "medium" : "short";

/** The Stage's title, in the display face, set by its length so a long one still reads as type, never a paragraph. */
export function StageTitle({
  title,
  as: Heading = "h1",
  id,
  className,
  children,
}: {
  title: string;
  as?: "h1" | "h2";
  id?: string;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <Heading
      id={id}
      tabIndex={-1}
      data-length={titleLength(title)}
      className={cn("display-title text-balance outline-none", className)}
    >
      {children ?? title}
    </Heading>
  );
}
