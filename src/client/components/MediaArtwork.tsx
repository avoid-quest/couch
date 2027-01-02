import { MediaArtwork as Artwork } from "@avoid.quest/ui";
import { Folder, type LucideIcon } from "lucide-react";
import {
  useCallback,
  useContext,
  useEffect,
  useState,
  type ComponentProps,
} from "react";

import { shapeRatio, type ArtShape } from "@/art-shape";
import { holdPicture, pictureRead, readPicture } from "@/artwork-light";
import { coverSizes } from "@/cover";
import { ignore } from "@/ignore";
import { cn } from "@/lib/utils";
import { storage } from "@/session/device-id";
import { SessionGateContext } from "@/session/gate-context";

import type { CoverSizes } from "../../shared/media";

const hue = (title: string) => {
  let hash = 7;
  for (const char of title)
    hash = (hash * 31 + (char.codePointAt(0) ?? 0)) >>> 0;
  return hash % 360;
};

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
      className="text-on-media absolute inset-0 flex"
      style={{
        background: Sign ? "oklch(.25 0 0)" : `oklch(.3 .05 ${hue(title)})`,
      }}
    >
      {Sign ? (
        // oxlint-disable-next-line shadcn/no-arbitrary-values -- The sign grows with its cover.
        <Sign className="m-auto size-[40cqi] max-h-1/2" />
      ) : collection ? (
        // oxlint-disable-next-line shadcn/no-arbitrary-values -- The sign grows with its cover.
        <Folder className="text-on-media/70 m-auto size-[max(1rem,20cqi)]" />
      ) : (
        <>
          {/* oxlint-disable-next-line shadcn/no-arbitrary-values -- The title is the cover, so its size and room grow with it. */}
          <span className="m-[7cqi] mt-auto line-clamp-4 h-fit pb-[.12em] text-[max(.75rem,12cqi)] leading-[.98] font-semibold text-balance break-words @max-[6rem]:hidden">
            {title.replace(/[/?&]/gu, "$&\u200b")}
          </span>
          {/* oxlint-disable-next-line shadcn/no-arbitrary-values -- The letter fills its cover, whatever its size. */}
          <span className="m-auto hidden text-[45cqi] leading-none font-semibold @max-[6rem]:block">
            {title.match(/[\p{L}\p{N}]/u)?.[0]?.toLocaleUpperCase()}
          </span>
        </>
      )}
    </span>
  );
}

export function MediaArtwork({
  thumbnail,
  images,
  title,
  collection = false,
  sign,
  bare = false,
  whole = false,
  priority = false,
  corners = "none",
  className,
}: {
  thumbnail?: string;
  images?: CoverSizes;
  title: string;
  collection?: boolean;
  sign?: LucideIcon;
  bare?: boolean;
  whole?: boolean;
  priority?: boolean;
  corners?: ComponentProps<typeof Artwork>["corners"];
  className?: string;
}) {
  const credentials = useContext(SessionGateContext)?.credentials;
  const src = href(thumbnail);
  const [refused, setRefused] = useState<{ src: string }>();
  const [viaCore, setViaCore] = useState<{ src: string; url: string | null }>();
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- Core reads a picture whose host refuses the browser.
  useEffect(() => {
    if (!credentials || refused?.src !== src) return;
    let live = true;
    const read = readPicture(src, credentials);
    read.url.then((url) => {
      if (live) setViaCore({ src, url });
    }, ignore);
    return () => {
      live = false;
      read.release();
    };
  }, [credentials, refused, src]);
  const known = viaCore?.src === src ? viaCore : undefined;
  const read = known ? known.url : pictureRead(src);
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- A picture that came through Core is held as long as it is shown.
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
      corners={corners}
      onError={(failed) => {
        if (failed === read) setViaCore({ src, url: null });
        else if (!known && !failed.startsWith("blob:"))
          setRefused({ src: failed });
      }}
      fallback={
        bare ? null : (
          <Cover title={title} collection={collection} sign={sign} />
        )
      }
      className={cn(
        "@container aspect-video w-full",
        // oxlint-disable-next-line shadcn/no-restyle -- A cover without a title shows what it stands on.
        bare && "bg-transparent",
        className
      )}
    />
  );
}

export const letterboxed =
  /^https:\/\/i\d?\.ytimg\.com\/vi(?:_webp)?\/[^/]+\/(?:hq|sd)?(?:default|[0-3])\.(?:jpg|webp)(?:\?|$)/u;
const href = (src: string | undefined) =>
  src && URL.canParse(src) ? new URL(src).href : "";
const shown = new Map<string, number>();
const untoldKey = "couch.art-ratios";
const isRatio = (entry: unknown): entry is [string, number] =>
  Array.isArray(entry) &&
  typeof entry[0] === "string" &&
  typeof entry[1] === "number";
const readUntold = () => {
  try {
    const entries: unknown = JSON.parse(storage.getItem(untoldKey) ?? "[]");
    return Array.isArray(entries) ? entries.filter(isRatio) : [];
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
export function useArtRatio(
  src: string | undefined,
  fallback: number,
  images?: CoverSizes
) {
  const [measured, setMeasured] = useState<{ src: string; ratio: number }>();
  const url = href(src);
  const { width, height } =
    coverSizes(src, images)?.find((image) => image.height) ?? {};
  const told = width && height ? width / height : fallback;
  const natural =
    measured?.src === url
      ? measured.ratio
      : (shown.get(url) ?? untold.get(url) ?? told);
  const ratio =
    Math.abs(natural - 4 / 3) < 0.01 && letterboxed.test(url)
      ? 16 / 9
      : natural;
  const ref = useCallback(
    (element: HTMLElement | null) => {
      if (!element) return;
      const read = () => {
        const own = [...element.querySelectorAll("img")].find(
          ({ src: theirs }) =>
            !!url && (theirs === url || theirs === pictureRead(url))
        );
        if (!own?.complete || !own.naturalWidth || !own.naturalHeight) return;
        const drawn = own.naturalWidth / own.naturalHeight;
        shown.set(url, drawn);
        if (drawn !== natural) setMeasured({ src: url, ratio: drawn });
        const isTold = Math.abs(drawn - (untold.get(url) ?? told)) < 0.02;
        if (!isTold && !letterboxed.test(url)) remember(url, drawn);
      };
      element.addEventListener("load", read, true);
      read();
      return () => element.removeEventListener("load", read, true);
    },
    [url, natural, told]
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
      style={{ "--art-ratio": ratio }}
      className={cn("block shrink-0 overflow-hidden", className)}
    />
  );
}
