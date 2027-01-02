import { useContext, useEffect, useState } from "react";

import { cachedArt, holdPicture, readArt, type Art } from "@/artwork-light";
import { useLitBy } from "@/light";
import { SessionGateContext } from "@/session/gate-context";

export function useArtwork(picture: string | undefined) {
  const credentials = useContext(SessionGateContext)?.credentials;
  const src =
    picture && /^(?:https?|blob):/u.test(picture) ? picture : undefined;
  const [art, setArt] = useState<{ src?: string; art: Art | null }>({
    art: null,
  });
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- A picture is read in the background, and held as long as it is shown.
  useEffect(() => {
    if (!src || cachedArt(src)) return;
    let live = true;
    const release = holdPicture(src);
    void readArt(src, credentials).then((found) => {
      if (live) setArt({ src, art: found });
    });
    return () => {
      live = false;
      release();
    };
  }, [src, credentials]);
  if (!src) return null;
  return cachedArt(src) ?? (art.src === src ? art.art : null);
}

export function Light({ playing }: { playing: string | undefined }) {
  const picture = useLitBy() ?? playing;
  const light = useArtwork(picture)?.light;
  const [shown, setShown] = useState<string[]>([]);
  if (light && shown.at(-1) !== light)
    setShown([...shown.filter((url) => url !== light), light]);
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
