import {
  useCallback,
  useContext,
  useEffect,
  useState,
  type ComponentProps,
  type CSSProperties,
} from "react";
import { shapeRatio, type ArtShape } from "@/art-shape";
import { Folder, type LucideIcon } from "lucide-react";
import { MediaArtwork as Artwork } from "@avoid.quest/ui";
import { cn } from "@/lib/utils";
import { coverSizes } from "@/cover";
import { holdPicture, pictureRead, readPicture } from "@/artwork-light";
import { SessionGateContext } from "@/session/gate-context";
import { storage } from "@/session/device-id";
import type { CoverSizes } from "../../shared/media";

/** The cover's hue, from its title. */
const hue = (title: string) => {
  let hash = 7;
  for (const char of title) hash = (hash * 31 + char.codePointAt(0)!) >>> 0;
  return hash % 360;
};

/**
 * What stands for a picture that isn't there: a deep tone of the title's own, dark enough that white over it keeps 7:1,
 * with the title large, sized to its frame. A frame too small for words (a row's) holds its first letter instead, and a
 * collection a folder. An address breaks after its slashes rather than inside a word.
 */
function Cover({
  title,
  collection,
  sign: Sign,
}: {
  title: string;
  collection: boolean;
  sign?: LucideIcon;
}) {
  return (
    <span
      aria-hidden="true"
      className="absolute inset-0 flex text-white"
      style={{ background: Sign ? "oklch(.25 0 0)" : `oklch(.3 .05 ${hue(title)})` }}
    >
      {Sign ? (
        <Sign className="m-auto size-[40cqi] max-h-1/2" />
      ) : collection ? (
        <Folder className="m-auto size-[max(1rem,20cqi)] text-white/70" />
      ) : (
        <>
          <span className="mt-auto m-[7cqi] line-clamp-4 h-fit pb-[.12em] text-[max(.75rem,12cqi)] leading-[.98] font-semibold text-balance break-words @max-[6rem]:hidden">
            {title.replace(/([/?&])/g, "$1\u200b")}
          </span>
          <span className="m-auto hidden text-[45cqi] leading-none font-semibold @max-[6rem]:block">
            {title.match(/[\p{L}\p{N}]/u)?.[0]?.toLocaleUpperCase()}
          </span>
        </>
      )}
    </span>
  );
}

/**
 * The shared artwork as Couch needs it: the item's cover in type where there is no picture, and a picture that its host
 * refuses a browser (RaiPlay's CDN refuses some phones) read through Core.
 */
export function MediaArtwork({
  thumbnail,
  images,
  title,
  collection = false,
  sign,
  bare = false,
  whole = false,
  priority = false,
  className,
}: {
  thumbnail?: string;
  /** The same picture in its sizes: the one that fits its frame here is loaded, and `thumbnail` when that fails. */
  images?: CoverSizes;
  title: string;
  collection?: boolean;
  /** What stands for it when it never has a picture, as a share (share-sign.ts): in place of the cover in type. */
  sign?: LucideIcon;
  /** Beside a title already set large: without a picture it is nothing. */
  bare?: boolean;
  /** Nothing of it is cut off. */
  whole?: boolean;
  /** The page's largest picture: fetched first, never lazily. */
  priority?: boolean;
  className?: string;
}) {
  const credentials = useContext(SessionGateContext)?.credentials;
  const src = href(thumbnail);
  const [refused, setRefused] = useState<{ src: string }>();
  // `url` is null once the browser couldn't draw what Core read either.
  const [viaCore, setViaCore] = useState<{ src: string; url: string | null }>();
  useEffect(() => {
    if (!credentials || refused?.src !== src) return;
    let live = true;
    const read = readPicture(src, credentials);
    read.url.then(
      (url) => {
        if (live) setViaCore({ src, url });
      },
      () => {},
    );
    return () => {
      live = false;
      read.release();
    };
  }, [refused, src]);
  const known = viaCore?.src === src ? viaCore : undefined;
  const read = known ? known.url : pictureRead(src);
  // A picture read through Core stays while it shows here.
  useEffect(() => (read ? holdPicture(src) : undefined), [src, read]);
  return (
    <Artwork
      alt=""
      title={title}
      src={read ?? src}
      images={read ? undefined : coverSizes(thumbnail, images)}
      fit={whole ? "contain" : "cover"}
      triesAgain
      priority={priority}
      onError={(failed) => {
        if (failed === read) setViaCore({ src, url: null });
        else if (!known && !failed.startsWith("blob:")) setRefused({ src: failed });
      }}
      fallback={bare ? null : <Cover title={title} collection={collection} sign={sign} />}
      className={cn(
        "@container aspect-video w-full rounded-none",
        bare && "bg-transparent",
        className,
      )}
    />
  );
}

/** YouTube's 4:3 thumbnail sizes (default, hqdefault, sddefault and the numbered frames) letterbox its 16:9 frame. */
export const letterboxed =
  /^https:\/\/i\d?\.ytimg\.com\/vi(?:_webp)?\/[^/]+\/(?:hq|sd)?(?:default|[0-3])\.(?:jpg|webp)(?:\?|$)/;
const href = (src: string | undefined) => (src && URL.canParse(src) ? new URL(src).href : "");
/** The shapes of the pictures this page has drawn. */
const shown = new Map<string, number>();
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
        // Its own picture, by its address or as Core read it: while one fades in, the last is there too.
        const own = [...element.querySelectorAll("img")].find(
          ({ src }) => !!url && (src === url || src === pictureRead(url)),
        );
        if (!own?.complete || !own.naturalWidth || !own.naturalHeight) return;
        const ratio = own.naturalWidth / own.naturalHeight;
        shown.set(url, ratio);
        if (ratio !== natural) setMeasured({ src: url, ratio });
        // Told sizes are rounded.
        const isTold = Math.abs(ratio - (untold.get(url) ?? told)) < 0.02;
        if (!isTold && !letterboxed.test(url)) remember(url, ratio);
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

export function CoverFrame({
  shape,
  thumbnail,
  images,
  className,
  ...props
}: {
  shape: ArtShape;
  thumbnail?: string;
  images?: CoverSizes;
} & ComponentProps<"span">) {
  const [ref, ratio] = useArtRatio(thumbnail, shapeRatio[shape], images);
  return (
    <span
      {...props}
      ref={ref}
      data-whole
      style={{ "--art-ratio": ratio } as CSSProperties}
      className={cn("block shrink-0 overflow-hidden", className)}
    />
  );
}
