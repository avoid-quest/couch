import {
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type CSSProperties,
  type ReactNode,
} from "react";
import { shapeRatio, type ArtShape } from "@/art-shape";
import { shapeWithin } from "@/artwork-light";
import { coverAt, coverSizes, largestCover } from "@/cover";
import { cn } from "@/lib/utils";
import { usePageLight } from "@/light";
import type { CoverSizes } from "../../shared/media";
import { useArtwork } from "./Light";
import { letterboxed, MediaArtwork, useArtRatio } from "./MediaArtwork";

// A picture narrower than this would be blown up across a window, and one less wide than this isn't a landscape.
const widePixels = 900,
  wideRatio = 1.3;
// How dark the page's ground lies over a picture so that ink keeps 4.5:1: `ink` is the brightest grey it still reads on.
const shade = (glare: number, ink: number) => {
  const grey = 255 * (glare <= 0.0031308 ? glare * 12.92 : 1.055 * glare ** (1 / 2.4) - 0.055);
  return Math.max(0, (grey - ink) / (grey - 8 || 1));
};

/**
 * Big picture: the top of Home and of every item's page. A large landscape spans the window and melts into the page. A
 * small one, a poster, a cover or a logo stands at the right in its own shape, and the light has the space. The title,
 * one line and the verbs stand at the lower left, dark enough behind for any picture; `below` is what follows from it.
 */
export function BigPicture({
  thumbnail,
  images,
  shape,
  logo = false,
  title,
  titled = title,
  as: Heading = "h1",
  line,
  above,
  below,
  low = false,
  className,
  children,
  ...props
}: {
  thumbnail?: string;
  images?: CoverSizes;
  /** Its kind's shape, until the picture's own is known. */
  shape: ArtShape;
  /** A mark, which keeps its margins. */
  logo?: boolean;
  title: string;
  /** The title as a link, where it leads somewhere. */
  titled?: ReactNode;
  as?: "h1" | "h2";
  line?: ReactNode;
  /** Where the page is, over the title. */
  above?: ReactNode;
  below?: ReactNode;
  /** An item's page, which has more to say under it than Home. */
  low?: boolean;
  /** The verbs, and what stands under them. */
  children?: ReactNode;
} & Omit<ComponentProps<"section">, "title">) {
  const large = largestCover(thumbnail, images);
  const small = coverAt(thumbnail, images, 16);
  const art = useArtwork(small);
  usePageLight(small);
  const [ref, ownRatio] = useArtRatio(large.thumbnail, shapeRatio[shape], large.images);
  // A film's black bars aren't of its picture. YouTube cuts them off its small ones, so they are read from what shows.
  const { crop } = useArtwork(shape === "video" ? large.thumbnail : undefined) ?? {};
  const whole = letterboxed.test(large.thumbnail ?? "") ? 4 / 3 : ownRatio;
  const ratio = crop ? shapeWithin(whole, crop) : ownRatio;
  const told = coverSizes(large.thumbnail, large.images)?.reduce(
    (most, { width = 0 }) => Math.max(most, width),
    0,
  );
  const [measured, setMeasured] = useState<{ src: string; width: number }>();
  const width = told || (measured?.src === large.thumbnail ? measured?.width : undefined);
  const frame = useRef<HTMLDivElement>(null);
  // One that can't be had leaves no gap, unless it comes after all.
  const [missing, setMissing] = useState<string>();
  const measure = () => {
    const image = frame.current?.querySelector("img");
    if (image?.naturalWidth) setMissing(undefined);
    if (!told && large.thumbnail && image?.complete && image.naturalWidth)
      setMeasured({ src: large.thumbnail, width: image.naturalWidth });
  };
  useLayoutEffect(measure, [large.thumbnail]);
  // What somebody drew for a video site has faces and words on it: it stands whole.
  const isCover = /ytimg\.com|jtvnw\.net|twitchcdn\.net/.test(large.thumbnail ?? "");
  const isMark = logo || art?.clear || /\.svg(\?|#|$)/i.test(large.thumbnail ?? "");
  // Nobody knows yet how large it is: it waits out of sight rather than change its place.
  const form =
    !large.thumbnail || missing === large.thumbnail
      ? "none"
      : isMark || ratio < wideRatio || isCover
        ? "beside"
        : width === undefined
          ? "unknown"
          : width < widePixels
            ? "beside"
            : "wide";
  const glare = art?.glare ?? { title: 1, top: 1 };
  return (
    <section
      {...props}
      data-big={form}
      data-low={low || undefined}
      className={cn("big", className)}
      style={
        {
          "--art-ratio": ratio,
          "--crop": crop ? Math.max(crop.across, crop.down) : 1,
          "--shade": shade(glare.title, 82),
          "--shade-top": shade(glare.top, 105),
        } as CSSProperties
      }
    >
      <div ref={ref} aria-hidden="true" className="contents">
        <div
          ref={frame}
          className="big-picture"
          data-mark={isMark || undefined}
          onLoadCapture={measure}
          onErrorCapture={() => setMissing(large.thumbnail)}
        >
          {large.thumbnail && (
            <MediaArtwork
              key={large.thumbnail}
              bare
              priority
              thumbnail={large.thumbnail}
              images={large.images}
              title={title}
            />
          )}
        </div>
      </div>
      <div className="big-copy">
        {above}
        <BigTitle as={Heading} title={title}>
          {titled}
        </BigTitle>
        {line && <div className="text-body text-soft">{line}</div>}
        {children}
      </div>
      {below}
    </section>
  );
}

/** A title in the big size, which is for names: a sentence, or a word too long for a phone at that size, takes a page's. */
export function BigTitle({
  title,
  as: Heading = "h1",
  id,
  children = title,
}: {
  title: string;
  as?: "h1" | "h2";
  id?: string;
  children?: ReactNode;
}) {
  const isLong = title.length > 28 || /\S{15}/.test(title);
  return (
    <Heading
      id={id}
      tabIndex={-1}
      title={title}
      className={cn(
        "line-clamp-3 pb-[.08em] font-semibold text-white text-balance wrap-anywhere outline-none",
        isLong ? "text-page" : "text-display",
      )}
    >
      {children}
    </Heading>
  );
}

/** Its place while nobody knows yet what it shows. */
export function BigPictureSkeleton({ low, above }: { low?: boolean; above?: ReactNode }) {
  return (
    <div
      role="status"
      aria-label="Loading…"
      data-loading="details"
      data-big="none"
      data-low={low || undefined}
      className="big"
    >
      <div className="big-copy">
        {above}
        <div aria-hidden="true" className="grid gap-4">
          <span className="h-14 w-4/5 rounded-md bg-muted" />
          <span className="h-4 w-2/5 rounded-md bg-muted" />
          <span className="mt-1 h-11 w-36 rounded-md bg-muted" />
        </div>
      </div>
    </div>
  );
}
