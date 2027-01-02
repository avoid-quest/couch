import { Button } from "@avoid.quest/ui";
import { useQuery } from "@tanstack/react-query";
import { Link2 } from "lucide-react";

import { forLaterQuery } from "@/api/for-later";
import { playlistsQuery } from "@/api/playlists";
import { historyQuery } from "@/api/progress";
import { providerFavoritesQuery } from "@/api/providers";
import { radioFavoritesListQuery } from "@/api/radio";
import { MediaTile } from "@/components/MediaTile";
import { Shelf } from "@/components/Shelf";
import { useSave } from "@/sections/saved/save";
import { useShell } from "@/sections/shell/shell-context";
import { isTvPresentation } from "@/session/presentation";
import { useSessionGate } from "@/session/session-context";

import type { ProviderItem } from "../../../shared/providers";

const firstChannels: Omit<ProviderItem, "id">[] = [
  {
    provider: "youtube",
    kind: "channel",
    title: "KEXP",
    url: "https://www.youtube.com/channel/UC3I2GFN_F8WudD_2jUZbojA",
    thumbnail:
      "https://yt3.googleusercontent.com/cl8yKGTNMIspmtTvc0UJIiFzn3b0jH-eOlSBwd4ODVbXNkxUEZ-7JVlCZi2DRPw8qtIDv-jN2Gg=s480-c-k-c0x00ffffff-no-rj",
  },
  {
    provider: "youtube",
    kind: "channel",
    title: "DW Documentary",
    url: "https://www.youtube.com/channel/UCW39zufHfsuGgpLviKh297Q",
    thumbnail:
      "https://yt3.googleusercontent.com/rgphL4c6DGPlwzkxIzE5tH0DPe1yuynH0nTdOAecCVIX5gUjJGsCwXtp9wnxjcsfqboL6C5aFg=s480-c-k-c0x00ffffff-no-rj",
  },
  {
    provider: "mixcloud",
    kind: "channel",
    title: "Kiosk Radio",
    url: "https://www.mixcloud.com/kioskradio/",
    thumbnail:
      "https://thumbnailer.mixcloud.com/unsafe/640x640/profile/2/d/6/8/69e8-512d-4de3-b910-94c4e9a4e5eb",
  },
  {
    provider: "soundcloud",
    kind: "collection",
    title: "Resident Advisor",
    url: "https://soundcloud.com/resident-advisor",
    thumbnail:
      "https://i1.sndcdn.com/avatars-2rP122hYiP5jfQRI-07LZoA-t1080x1080.jpg",
  },
  {
    provider: "archives",
    kind: "collection",
    title: "The NTS Breakfast Show w/ Flo",
    url: "https://www.nts.live/shows/the-breakfast-show-flo",
    thumbnail:
      "https://media2.ntslive.co.uk/resize/1600x1600/857eb019-80a6-4115-a562-a33470fa613e_1774483200.jpeg",
  },
];

export function useNothingYet() {
  const { credentials, recentRadio } = useShell();
  const { connected } = useSessionGate();
  const enabled = { enabled: connected };
  const later = useQuery({
    ...forLaterQuery(credentials),
    ...enabled,
    select: ({ items }) => items.length,
    notifyOnChangeProps: ["data"],
  });
  const played = useQuery({
    ...historyQuery(credentials),
    ...enabled,
    select: ({ items }) => items.length,
    notifyOnChangeProps: ["data"],
  });
  const channels = useQuery({
    ...providerFavoritesQuery(credentials),
    ...enabled,
    select: ({ favorites }) => favorites.length,
    notifyOnChangeProps: ["data"],
  });
  const stations = useQuery({
    ...radioFavoritesListQuery(credentials),
    ...enabled,
    select: ({ favorites }) => favorites.length,
    notifyOnChangeProps: ["data"],
  });
  const lists = useQuery({
    ...playlistsQuery(credentials),
    ...enabled,
    select: ({ playlists }) => playlists.length,
    notifyOnChangeProps: ["data"],
  });
  const counts = [later, played, channels, stations, lists];
  return !recentRadio.length && counts.every(({ data }) => data === 0);
}

function Channel({ channel }: { channel: Omit<ProviderItem, "id"> }) {
  const { credentials } = useShell();
  const { saved, disabled, run } = useSave(credentials)({
    kind: "found",
    item: channel,
  });
  return (
    <MediaTile
      title={channel.title}
      meta={saved ? "Saved" : "Save"}
      shape="square"
      thumbnail={channel.thumbnail}
      aria-label={`Save ${channel.title}`}
      aria-pressed={saved}
      onClick={() => !disabled && run()}
    />
  );
}

export function ChannelsRow() {
  return (
    <Shelf title="Channels">
      {firstChannels.map((channel) => (
        <Channel key={channel.url} channel={channel} />
      ))}
    </Shelf>
  );
}

export function PasteLink() {
  const { focusSearch } = useShell();
  if (isTvPresentation()) return null;
  return (
    <Button
      variant="secondary"
      className="justify-self-start"
      onClick={() => focusSearch()}
    >
      <Link2 aria-hidden="true" />
      Paste a link
    </Button>
  );
}
