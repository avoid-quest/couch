import type { IdentifiedSong } from "../../../shared/identified-song";
import type { RadioGuide } from "../../../shared/radio";
import { AlbumSongs } from "./AlbumSongs";
import { IdentifiedHere, LaterToday } from "./StationDay";
import { usePlaying } from "./usePlaying";

/** What belongs to what plays, beside its artwork: the songs identified in it, its album's songs, its station's day. */
export function PlayerBeside({ songs, guide }: { songs: IdentifiedSong[]; guide?: RadioGuide }) {
  const { album } = usePlaying();
  return (
    <div className="@container">
      <div className="grid gap-x-12 gap-y-8 @3xl:has-[>:nth-child(2)]:grid-cols-2">
        {songs.length > 0 && <IdentifiedHere songs={songs} />}
        {album && <AlbumSongs key={album.url} album={album} />}
        {guide && <LaterToday guide={guide} />}
      </div>
    </div>
  );
}
