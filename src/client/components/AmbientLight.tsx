import { useContext, useEffect, useState, type CSSProperties } from "react";
import { artworkBytes, cachedArt, neutralTone, readArt, type Art } from "@/artwork-light";
import { SessionGateContext } from "@/session/gate-context";
import { ApiError } from "@/api/client";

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

/**
 * The player's tone (docs/design.md, Colour) as its custom property, `--tone`, for the player's root: the side player,
 * the capsule, the dock, the full player and the Where it plays sheet (bg-tone). `src` is what plays' picture; without
 * one, or before its first read, the neutral tone. index.css eases it over 400 ms.
 */
export function usePlayerTone(src: string | undefined) {
  const tone = useArtwork(src)?.tone ?? neutralTone;
  return { "--tone": tone } as CSSProperties;
}

/**
 * The artwork at `src` as Core serves it, for an image to show: a phone or a browser can be refused a host's picture
 * (RaiPlay's) that Core reads. Undefined while loading, or when it can't be had; with `fallback`, `src` itself then, or
 * null where its host says it's gone, so the item's own cover stands instead.
 */
export function useArtworkPicture(src: string | undefined, fallback = false) {
  const credentials = useContext(SessionGateContext)?.credentials;
  const [picture, setPicture] = useState<{ src: string; url: string | null }>();
  useEffect(() => {
    if (!src) return;
    let live = true,
      url: string | undefined;
    void artworkBytes(src, credentials).then(
      (bytes) => {
        if (!live) return;
        url = URL.createObjectURL(bytes);
        setPicture({ src, url });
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
      if (url) URL.revokeObjectURL(url);
    };
  }, [src]);
  return picture && picture.src === src ? picture.url : undefined;
}
