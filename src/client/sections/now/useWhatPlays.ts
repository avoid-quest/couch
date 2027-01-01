import { relatedLinks } from "@/components/MediaContext";
import { shareSign } from "@/components/share-sign";
import { mediaCaption } from "@/media-caption";
import { useStationShow } from "@/sections/home/on-air";
import { useShell } from "@/sections/shell/shell-context";
import { useSessionGate } from "@/session/session-context";

/**
 * What plays, by the same names in the now-playing bar, the player and Remote: a station's show gives its title and
 * artwork, and the station is a link under it. Without a show the title is the station, so there is no link to repeat it.
 */
export function useWhatPlays() {
  const { current } = useShell();
  const { state } = useSessionGate();
  const share = state?.liveSources?.find((source) => source.id === current?.liveSourceId);
  const show = useStationShow();
  // An episode goes by its series, then says which it is.
  const caption = current && mediaCaption(current);
  return {
    show,
    title: show?.title || caption?.title,
    episode: show ? undefined : caption?.lead,
    // A song of Spotify names its artist and has no page of theirs.
    byline:
      current &&
      !show &&
      !caption?.lead &&
      !relatedLinks({ creator: current.creator, collection: current.collection }).links.length
        ? current.subtitle
        : undefined,
    artwork: show?.artworkUrl
      ? { thumbnail: show.artworkUrl, images: show.images, title: show.title }
      : {
          thumbnail: current?.thumbnail,
          images: current?.images,
          title: current?.title ?? "",
          sign: share && shareSign(share),
        },
    station:
      show && current?.source.startsWith("radio:")
        ? { id: current.source.slice(6), title: current.title }
        : undefined,
  };
}
