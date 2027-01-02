import {
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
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

const widePixels = 900,
  wideRatio = 1.3;
const shade = (glare: number, ink: number) => {
  const grey =
    255 *
    (glare <= 0.0031308 ? glare * 12.92 : 1.055 * glare ** (1 / 2.4) - 0.055);
  return Math.max(0, (grey - ink) / (grey - 8 || 1));
};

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
  const isLong =
    title.length > 28 || title.split(/\s/u).some((word) => word.length >= 15);
  return (
    <Heading
      id={id}
      tabIndex={-1}
      className={cn(
        // oxlint-disable-next-line shadcn/no-arbitrary-values -- Room for the tails of its letters, which the cut after three lines would take.
        "text-on-media line-clamp-3 pb-[.08em] font-semibold text-balance wrap-anywhere outline-none",
        isLong ? "text-page" : "text-display"
      )}
    >
      {children}
    </Heading>
  );
}

const coverWidthOf = (thumbnail?: string, images?: CoverSizes) =>
  Math.max(
    0,
    ...(coverSizes(thumbnail, images) ?? []).map(({ width = 0 }) => width)
  );

const pictureFormOf = ({
  thumbnail,
  missing,
  isMark,
  ratio,
  width,
}: {
  thumbnail?: string;
  missing?: string;
  isMark: boolean;
  ratio: number;
  width?: number;
}) => {
  if (!thumbnail || missing === thumbnail) return "none";
  const isCover = /ytimg\.com|jtvnw\.net|twitchcdn\.net/u.test(thumbnail);
  if (isMark || ratio < wideRatio || isCover) return "beside";
  if (width === undefined) return "unknown";
  return width < widePixels ? "beside" : "wide";
};

function useCoverWidth(thumbnail?: string, images?: CoverSizes) {
  const told = coverWidthOf(thumbnail, images);
  const [measured, setMeasured] = useState<{ src: string; width: number }>();
  const [missing, setMissing] = useState<string>();
  const frame = useRef<HTMLDivElement>(null);
  const measure = () => {
    const image = frame.current?.querySelector("img");
    if (image?.naturalWidth) setMissing(undefined);
    if (!told && thumbnail && image?.complete && image.naturalWidth)
      setMeasured({ src: thumbnail, width: image.naturalWidth });
  };
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- Only the page knows how large a picture is that no source told.
  useLayoutEffect(measure, [thumbnail]);
  const width =
    told || (measured?.src === thumbnail ? measured?.width : undefined);
  return { frame, width, missing, setMissing, measure };
}

const isMarkPicture = (
  logo: boolean,
  clear: boolean | undefined,
  thumbnail: string | undefined
) => logo || clear || /\.svg(?:\?|#|$)/iu.test(thumbnail ?? "");

const artStyle = ({
  ratio,
  crop,
  glare = { title: 1, top: 1 },
}: {
  ratio: number;
  crop?: { across: number; down: number };
  glare?: { title: number; top: number };
}) => ({
  "--art-ratio": ratio,
  "--crop": crop ? Math.max(crop.across, crop.down) : 1,
  "--shade": shade(glare.title, 82),
  "--shade-top": shade(glare.top, 105),
});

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
  shape: ArtShape;
  logo?: boolean;
  title: string;
  titled?: ReactNode;
  as?: "h1" | "h2";
  line?: ReactNode;
  above?: ReactNode;
  below?: ReactNode;
  low?: boolean;
  children?: ReactNode;
} & Omit<ComponentProps<"section">, "title">) {
  const large = largestCover(thumbnail, images);
  const small = coverAt(thumbnail, images, 16);
  const art = useArtwork(small);
  usePageLight(small);
  const [ref, ownRatio] = useArtRatio(
    large.thumbnail,
    shapeRatio[shape],
    large.images
  );
  const { crop } =
    useArtwork(shape === "video" ? large.thumbnail : undefined) ?? {};
  const whole = letterboxed.test(large.thumbnail ?? "") ? 4 / 3 : ownRatio;
  const ratio = crop ? shapeWithin(whole, crop) : ownRatio;
  const { frame, width, missing, setMissing, measure } = useCoverWidth(
    large.thumbnail,
    large.images
  );
  const isMark = isMarkPicture(logo, art?.clear, large.thumbnail);
  const form = pictureFormOf({
    thumbnail: large.thumbnail,
    missing,
    isMark,
    ratio,
    width,
  });
  return (
    <section
      {...props}
      data-big={form}
      data-low={low || undefined}
      className={cn("big", className)}
      style={artStyle({ ratio, crop, glare: art?.glare })}
    >
      <div ref={ref} aria-hidden="true" className="contents">
        <div
          ref={frame}
          className="big-picture"
          data-mark={isMark || undefined}
          data-portrait={ratio < 0.85 || undefined}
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

export function BigPictureSkeleton({
  low,
  above,
}: {
  low?: boolean;
  above?: ReactNode;
}) {
  return (
    <div
      // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- An output holds words, and these are blocks.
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
          <span className="bg-muted h-14 w-4/5 rounded-md" />
          <span className="bg-muted h-4 w-2/5 rounded-md" />
          <span className="bg-muted mt-1 h-11 w-36 rounded-md" />
        </div>
      </div>
    </div>
  );
}
