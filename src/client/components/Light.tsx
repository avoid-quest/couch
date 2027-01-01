import { useContext, useEffect, useState } from "react";
import { cachedArt, holdPicture, readArt, type Art } from "@/artwork-light";
import { useLitBy } from "@/light";
import { SessionGateContext } from "@/session/gate-context";

/** What was read of a picture, at once when this page has read it before; null while reading or unreadable. */
export function useArtwork(picture: string | undefined) {
  const credentials = useContext(SessionGateContext)?.credentials;
  const src = picture && /^(https?|blob):/.test(picture) ? picture : undefined;
  const [art, setArt] = useState<{ src?: string; art: Art | null }>({ art: null });
  useEffect(() => {
    if (!src || cachedArt(src)) return;
    let live = true;
    const release = holdPicture(src);
    void readArt(src, credentials).then((art) => {
      if (live) setArt({ src, art });
    });
    return () => {
      live = false;
      release();
    };
  }, [src]);
  if (!src) return null;
  return cachedArt(src) ?? (art.src === src ? art.art : null);
}

/**
 * The one light behind the page. A new one fades in over the last, by opacity alone, and the last goes once it is
 * covered. While a picture is read the light stays as it is.
 */
export function Light({ playing }: { playing: string | undefined }) {
  const picture = useLitBy() ?? playing;
  const light = useArtwork(picture)?.light;
  const [shown, setShown] = useState<string[]>([]);
  if (light && shown.at(-1) !== light) setShown([...shown.filter((url) => url !== light), light]);
  return (
    <div aria-hidden="true" className="light" data-lit={!!picture || undefined}>
      {shown.map((url) => (
        <img
          key={url}
          src={url}
          alt=""
          onAnimationEnd={() => setShown((all) => all.slice(all.indexOf(url)))}
        />
      ))}
    </div>
  );
}
