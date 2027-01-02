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
      title={title}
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
  const told = Math.max(
    0,
    ...(coverSizes(large.thumbnail, large.images) ?? []).map(
      ({ width = 0 }) => width
    )
  );
  const [measured, setMeasured] = useState<{ src: string; width: number }>();
  const width =
    told || (measured?.src === large.thumbnail ? measured?.width : undefined);
  const frame = useRef<HTMLDivElement>(null);
  const [missing, setMissing] = useState<string>();
  const measure = () => {
    const image = frame.current?.querySelector("img");
    if (image?.naturalWidth) setMissing(undefined);
    if (!told && large.thumbnail && image?.complete && image.naturalWidth)
      setMeasured({ src: large.thumbnail, width: image.naturalWidth });
  };
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- Only the page knows how large a picture is that no source told.
  useLayoutEffect(measure, [large.thumbnail]);
  const isCover = /ytimg\.com|jtvnw\.net|twitchcdn\.net/u.test(
    large.thumbnail ?? ""
  );
  const isMark =
    logo || art?.clear || /\.svg(?:\?|#|$)/iu.test(large.thumbnail ?? "");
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
      style={{
        "--art-ratio": ratio,
        "--crop": crop ? Math.max(crop.across, crop.down) : 1,
        "--shade": shade(glare.title, 82),
        "--shade-top": shade(glare.top, 105),
      }}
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
