import { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Folder, type LucideIcon } from "lucide-react";
import { pickImage } from "@avoid.quest/sources";
import { cn } from "@/lib/utils";
import { coverSizes, coverWidth } from "@/cover";
import { holdPicture, pictureRead, readPicture } from "@/artwork-light";
import { SessionGateContext } from "@/session/gate-context";
import { storage } from "@/session/device-id";
import type { CoverSizes } from "../../shared/media";

/**
 * Contained artwork. Without any, the frame is a cover set in type: a deep tone of its own, hashed from the title (so
 * a shelf of missing artwork isn't a row of grey squares, and an item keeps its tone everywhere), with the title large
 * at its bottom left, sized to the frame (a container query), so it keeps the shelf's rhythm and reads as the item's
 * own cover. The tone is dark enough (OKLCH lightness .3) that white ink over it keeps 7:1. A frame too
 * small for words (a row's or the bar's thumbnail) holds the title's first letter instead, and a collection a folder. An
 * address breaks after its slashes rather than inside a word. A `bare` picture (the Stage's, beside a title already set
 * large) has no cover: without artwork it is nothing.
 * Its fill and ink are set by value, not by .bg-muted or .text-muted-foreground, which a focused control changes for its
 * inverted ground (index.css) while artwork keeps its own, and on an inner layer so a caller's ground for the picture
 * doesn't cover it.
 */
// Loaded artwork keeps its proportions as well as its fade state across route mounts.
const shown = new Map<string, number | undefined>();
// Artwork may fail just because the network isn't up yet (a TV that starts before it), so a failed picture is tried
// again after these pauses: about a minute in all, then its cover stays, so a picture that is really gone isn't refetched.
const retryDelays = [5_000, 15_000, 45_000];
/** The cover's hue, from its title. */
const hue = (title: string) => {
  let hash = 7;
  for (const char of title) hash = (hash * 31 + char.codePointAt(0)!) >>> 0;
  return hash % 360;
};

export function MediaArtwork({
  thumbnail,
  images,
  title,
  collection = false,
  sign: Sign,
  bare = false,
  priority = false,
  className = "",
}: {
  thumbnail?: string;
  /** The same picture in its sizes: the one that fits its frame here is loaded, and `thumbnail` when that fails. */
  images?: CoverSizes;
  title: string;
  collection?: boolean;
  /** What stands for it when it never has a picture, as a share (share-sign.ts): in place of the cover in type. */
  sign?: LucideIcon;
  bare?: boolean;
  /** The page's largest picture (a Stage's): fetched first, never lazily. */
  priority?: boolean;
  className?: string;
}) {
  const credentials = useContext(SessionGateContext)?.credentials;
  const [failure, setFailure] = useState({ src: "", count: 0, waiting: false });
  // A host can refuse a browser its picture (RaiPlay's CDN refuses some phones) while Core reads it: a picture that
  // fails is read once through Core before its cover stands.
  const [viaCore, setViaCore] = useState<{ src: string; url: string }>();
  let src = "";
  try {
    const url = new URL(thumbnail ?? "");
    if (["https:", "http:", "blob:"].includes(url.protocol) && !url.username && !url.password)
      src = url.href;
  } catch {
    /* Missing artwork sets the title in type. */
  }
  // Artwork fades in once it has loaded, rather than popping in over its frame; art this page already showed (another
  // tab, a revisit) is there at once.
  const [loadedSrc, setLoadedSrc] = useState(() => (shown.has(src) ? src : ""));
  const image = useRef<HTMLImageElement>(null);
  // The read holds its picture until this artwork lets it go, read or not: another picture, another read, or unmounting.
  const release = useRef<() => void>(undefined);
  const letGo = () => {
    release.current?.();
    release.current = undefined;
  };
  useEffect(() => letGo, [src]);
  const shownSrc = (viaCore?.src === src ? viaCore.url : undefined) ?? pictureRead(src) ?? src;
  const throughCore = shownSrc !== src;
  // A picture read through Core stays while it shows here.
  useEffect(() => (throughCore ? holdPicture(src) : undefined), [src, throughCore]);
  const failed = failure.src === src && failure.waiting;
  // Its frame's size decides which one loads, and nothing does before it has one. A frame that grows asks again.
  const sizes = failure.src !== src && !throughCore ? coverSizes(thumbnail, images) : undefined;
  const [wide, setWide] = useState(0);
  useLayoutEffect(() => {
    const element = image.current;
    if (!element || !sizes) return;
    const measure = () => {
      const { clientWidth: width, clientHeight: height } = element;
      setWide((known) => Math.max(known, coverWidth(sizes, { width, height }, devicePixelRatio)));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [sizes]);
  const fitting = sizes && wide ? pickImage(sizes, { width: wide })?.url : undefined;
  useLayoutEffect(() => {
    // A decoded browser-cache hit must not fade from transparent on every route revisit.
    if (
      src !== loadedSrc &&
      image.current?.complete &&
      image.current.naturalWidth &&
      image.current.naturalHeight
    ) {
      shown.set(src, image.current.naturalWidth / image.current.naturalHeight);
      setLoadedSrc(src);
    }
  }, [src, loadedSrc, fitting]);
  // A read for another picture, or one that failed too, is let go.
  useEffect(() => {
    if (viaCore && (viaCore.src !== src || failed)) setViaCore(undefined);
  }, [viaCore, src, failed]);
  useEffect(() => {
    const delay = retryDelays[failure.count - 1];
    if (!failed || delay === undefined) return;
    const timer = setTimeout(
      () => setFailure((current) => ({ ...current, waiting: false })),
      delay,
    );
    return () => clearTimeout(timer);
  }, [failed, failure.count]);
  return src && !failed ? (
    <img
      ref={image}
      className={cn(
        "media-artwork block w-full aspect-video object-cover bg-muted motion-safe:transition-opacity motion-safe:duration-200 motion-safe:not-data-loaded:opacity-0",
        className,
      )}
      data-loaded={src === loadedSrc || shown.has(src) || undefined}
      // `src` stays the item's own address, which its light and its proportions go by.
      srcSet={fitting ? `${fitting} 1x` : undefined}
      src={sizes && !wide ? undefined : shownSrc}
      alt=""
      loading={priority ? "eager" : "lazy"}
      fetchPriority={priority ? "high" : undefined}
      decoding="async"
      referrerPolicy="no-referrer"
      onLoad={(event) => {
        const { naturalWidth, naturalHeight } = event.currentTarget;
        shown.set(src, naturalWidth && naturalHeight ? naturalWidth / naturalHeight : undefined);
        setLoadedSrc(src);
      }}
      onError={() => {
        const fail = () =>
          setFailure((current) => ({
            src,
            count: current.src === src ? current.count + 1 : 1,
            waiting: true,
          }));
        if (throughCore || !credentials || src.startsWith("blob:")) return fail();
        letGo();
        const read = readPicture(src, credentials);
        release.current = read.release;
        // One let go of has nothing to say here any more, and one that failed holds nothing.
        const isHeld = () => release.current === read.release;
        read.url.then(
          (url) => {
            if (isHeld()) setViaCore({ src, url });
          },
          () => {
            if (!isHeld()) return;
            letGo();
            fail();
          },
        );
      }}
    />
  ) : bare ? null : (
    <span
      className={cn(
        "media-artwork @container relative flex w-full aspect-video overflow-hidden",
        className,
      )}
      aria-hidden="true"
    >
      <span
        className="absolute inset-0 flex text-white"
        style={{ background: Sign ? "oklch(.25 0 0)" : `oklch(.3 .05 ${hue(title)})` }}
      >
        {Sign ? (
          <Sign className="m-auto size-[40cqi] max-h-1/2" />
        ) : collection ? (
          <Folder className="m-auto size-[max(1rem,20cqi)] text-white/70" />
        ) : (
          <>
            <span className="mt-auto m-[7cqi] line-clamp-4 h-fit pb-[.12em] text-[max(.75rem,12cqi)] leading-[.98] font-semibold tracking-[-.03em] text-balance break-words @max-[6rem]:hidden in-[.rounded-full]:hidden">
              {title.replace(/([/?&])/g, "$1\u200b")}
            </span>
            <span className="m-auto hidden text-[45cqi] leading-none font-semibold @max-[6rem]:block in-[.rounded-full]:block">
              {title.match(/[\p{L}\p{N}]/u)?.[0]?.toLocaleUpperCase()}
            </span>
          </>
        )}
      </span>
    </span>
  );
}

// YouTube's 4:3 thumbnail sizes (default, hqdefault, sddefault and the numbered frames) letterbox its 16:9 frame.
const letterboxed =
  /^https:\/\/i\d?\.ytimg\.com\/vi(?:_webp)?\/[^/]+\/(?:hq|sd)?(?:default|[0-3])\.(?:jpg|webp)(?:\?|$)/;
const href = (src: string | undefined) => {
  try {
    return new URL(src ?? "").href;
  } catch {
    return "";
  }
};
// The shapes that no source told, such as NTS's: the next time these covers have them from the start.
const untoldKey = "couch.art-ratios";
const readUntold = (): [string, number][] => {
  try {
    return JSON.parse(storage.getItem(untoldKey) ?? "[]");
  } catch {
    return [];
  }
};
const untold = new Map(readUntold());
function remember(url: string, ratio: number) {
  untold.delete(url);
  untold.set(url, ratio);
  storage.setItem(untoldKey, JSON.stringify([...untold].slice(-100)));
}
/**
 * The picture's own proportions (width over height), read from the image inside the element once it has loaded, so
 * the Stage and the player size it whole at its true shape. Until then they are what this device last read, what its
 * source says of its `images`, or `fallback` (its kind's shape), which also stands when the picture tells none (a vector
 * logo without a size).
 */
export function useArtRatio(src: string | undefined, fallback: number, images?: CoverSizes) {
  const [measured, setMeasured] = useState<{ src: string; ratio: number }>();
  const url = href(src);
  const { width, height } = coverSizes(src, images)?.find((image) => image.height) ?? {};
  const told = width && height ? width / height : fallback;
  const natural =
    measured?.src === url ? measured.ratio : (shown.get(url) ?? untold.get(url) ?? told);
  // YouTube's 4:3 thumbnails (hqdefault) are its 16:9 frame between black bars: they show at 16:9, their bars cropped.
  const ratio = Math.abs(natural - 4 / 3) < 0.01 && letterboxed.test(url) ? 16 / 9 : natural;
  const ref = useCallback(
    (element: HTMLElement | null) => {
      if (!element) return;
      const read = () => {
        const image = element.querySelector("img");
        // The image shows its address, or the picture Core read for it (MediaArtwork).
        if (
          !image ||
          (image.src !== url && (!url || image.src !== pictureRead(url))) ||
          !image.complete ||
          !image.naturalWidth ||
          !image.naturalHeight
        )
          return;
        const own = image.naturalWidth / image.naturalHeight;
        if (own !== natural) setMeasured({ src: url, ratio: own });
        // Told sizes are rounded.
        const isTold = Math.abs(own - (untold.get(url) ?? told)) < 0.02;
        if (!isTold && !letterboxed.test(url)) remember(url, own);
      };
      // A load doesn't bubble, but it passes the element on its way down.
      element.addEventListener("load", read, true);
      read();
      return () => element.removeEventListener("load", read, true);
    },
    [url, natural, told],
  );
  return [ref, ratio] as const;
}
