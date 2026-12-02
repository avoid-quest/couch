import { useContext, useEffect, useState, type CSSProperties } from "react";
import { artworkBytes, cachedArt, neutralTone, readArt, type Art } from "@/artwork-light";
import { SessionGateContext } from "@/session/gate-context";
import { ApiError } from "@/api/client";
import { wasShown } from "@/components/MediaArtwork";

/** What was read of the artwork at `src` (its tone, its edges), at once when this page has read it before; null while reading or unreadable. */
export function useArtwork(src: string | undefined) {
  const credentials = useContext(SessionGateContext)?.credentials;
  const usable = !!src && /^(https?|blob):/.test(src);
  const [art, setArt] = useState<Art | null>(() => (usable ? cachedArt(src) : null));
  useEffect(() => {
    if (!usable) {
      setArt(null);
      return;
    }
    // The last tone stays until the next is read, so the player eases from one to the other.
    let live = true;
    void readArt(src, credentials).then((value) => {
      if (live) setArt(value);
    });
    return () => {
      live = false;
    };
  }, [src, usable]);
  return art;
}

// Logos this page couldn't read (an SVG, which Core doesn't fetch), so their plate is chosen at once the next time.
const unread = new Set<string>();

/**
 * A logo's square plate (docs/design.md, Show the whole picture), as the classes of the frame its image fills: a logo
 * drawn on nothing stands on Raise when it is light (or while it is read) and on ink when it is dark or can't be read
 * (most logos made for the web are dark on white), never a grey of its own; a logo with its own ground stands on black.
 * Either way it keeps a margin of 14% inside the square.
 */
export function useLogoPlate(src: string | undefined, logo: boolean) {
  const credentials = useContext(SessionGateContext)?.credentials;
  const target = logo && src && /^(https?|blob):/.test(src) ? src : undefined;
  const [read, setRead] = useState<{ src: string; art: Art | null }>();
  useEffect(() => {
    if (!target || cachedArt(target)) return;
    let live = true;
    void readArt(target, credentials).then((art) => {
      if (art) unread.delete(target);
      else unread.add(target);
      if (live) setRead({ src: target, art });
    });
    return () => {
      live = false;
    };
  }, [target]);
  if (!logo) return undefined;
  const art = target
    ? (cachedArt(target) ?? (read?.src === target ? read.art : undefined))
    : undefined;
  const ground =
    art?.clear === false
      ? "bg-background"
      : art?.light || (art === undefined && !(target && unread.has(target)))
        ? "bg-popover"
        : "bg-foreground";
  return `[&_img]:bg-transparent [&_img]:p-[14%] ${ground}`;
}

/** How lit the page is (docs/design.md, the wash): `lit` while something plays, `low` while paused or after it, none before anything has played here. */
type Wash = "lit" | "low" | undefined;

const lastToneKey = "couch.last-tone";
const storedTone = () => {
  try {
    return localStorage.getItem(lastToneKey);
  } catch {
    return null;
  }
};

/**
 * The player's tone (docs/design.md, Colour) as its custom property, `--tone`, for the player's root: the side player,
 * the capsule, the dock, the full player and the Where it plays sheet (bg-tone); without a picture, or before its first
 * read, the neutral tone; index.css eases it over 400 ms. With it, the page's wash: what plays lights the page from
 * the top, and once it stops the last tone stays at the low strength (`--wash-tone`, the afterglow), kept in memory and
 * in this browser's storage, so a fresh window starts in it. `--tone` itself goes back to neutral, which Choose where it plays stands on.
 */
export function useShellLight(src: string | undefined, playing: "playing" | "paused" | undefined) {
  const art = useArtwork(src);
  const tone = art?.tone ?? neutralTone;
  const [last, setLast] = useState(storedTone);
  // A picture still being read has no tone to keep yet; one without a picture keeps the neutral tone.
  const settled = !!playing && (!src || !!art);
  useEffect(() => {
    if (!settled || tone === last) return;
    setLast(tone);
    try {
      localStorage.setItem(lastToneKey, tone);
    } catch {
      // Without storage the afterglow lasts as long as this window.
    }
  }, [settled, tone]);
  const wash: Wash = playing === "playing" ? "lit" : playing || last ? "low" : undefined;
  return {
    wash,
    style: { "--tone": tone, ...(!playing && last && { "--wash-tone": last }) } as CSSProperties,
  };
}

// Pictures read through Core, by address, as object URLs: the side player, the full player and the desk show one picture
// from one read, at once where another already has it. Kept while the page lives, the oldest let go past 64.
const pictures = new Map<string, string>();
const reading = new Map<string, Promise<string>>();
const readPicture = (src: string, credentials: Parameters<typeof artworkBytes>[1]) => {
  let read = reading.get(src);
  if (!read) {
    read = artworkBytes(src, credentials)
      .then((bytes) => {
        const url = URL.createObjectURL(bytes);
        pictures.set(src, url);
        for (const [old, oldUrl] of pictures) {
          if (pictures.size <= 64) break;
          pictures.delete(old);
          URL.revokeObjectURL(oldUrl);
        }
        return url;
      })
      .finally(() => reading.delete(src));
    reading.set(src, read);
  }
  return read;
};

/**
 * The artwork at `src` as Core serves it, for an image to show: a phone or a browser can be refused a host's picture
 * (RaiPlay's) that Core reads. At once where this page has it already (read through Core, or shown straight from its
 * host, as a tile shows it); undefined while loading, or when it can't be had; with `fallback`, `src` itself then, or
 * null where its host says it's gone, so the item's own cover stands instead.
 */
export function useArtworkPicture(src: string | undefined, fallback = false) {
  const credentials = useContext(SessionGateContext)?.credentials;
  const known = src ? (pictures.get(src) ?? (wasShown(src) ? src : undefined)) : undefined;
  const [picture, setPicture] = useState<{ src: string; url: string | null }>();
  useEffect(() => {
    if (!src || known) return;
    let live = true;
    readPicture(src, credentials).then(
      (url) => {
        if (live) setPicture({ src, url });
      },
      // Straight from its host where Core couldn't read it, unless the host said it's gone (a removed video's
      // thumbnail is the host's own placeholder).
      (error: unknown) => {
        if (live && fallback)
          setPicture({ src, url: error instanceof ApiError && error.status === 404 ? null : src });
      },
    );
    return () => {
      live = false;
    };
  }, [src, known, credentials, fallback]);
  return known ?? (picture && picture.src === src ? picture.url : undefined);
}
