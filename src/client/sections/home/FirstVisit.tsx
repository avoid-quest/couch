import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { Check, Plus } from "lucide-react";
import { Button, Input } from "@avoid.quest/ui";
import { apiSend } from "@/api/client";
import { forLaterQuery } from "@/api/for-later";
import { playlistsQuery } from "@/api/playlists";
import { historyQuery } from "@/api/progress";
import { providerFavoritesQuery } from "@/api/providers";
import { radioFavoritesListQuery } from "@/api/radio";
import { MediaArtwork } from "@/components/MediaArtwork";
import { Shelf } from "@/components/Shelf";
import { useRemovals } from "@/sections/saved/removals";
import { searchLocation } from "@/search-route";
import { useShell } from "@/sections/shell/shell-context";
import { isTvPresentation } from "@/session/presentation";
import { useSessionGate } from "@/session/session-context";
import { failed } from "@/toasts";
import type { ProviderItem } from "../../../shared/providers";

// Each publishes every week, so New has something soon: one for each source that says when, and for different tastes.
const channels: Omit<ProviderItem, "id">[] = [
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
    thumbnail: "https://i1.sndcdn.com/avatars-2rP122hYiP5jfQRI-07LZoA-t1080x1080.jpg",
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

/** Whether nobody has saved or played anything yet, a station included; false while that isn't known. */
export function useNothingYet() {
  const { credentials, recentRadio } = useShell();
  const { connected } = useSessionGate();
  const enabled = { enabled: connected };
  // `every` short-circuits once one list isn't empty; tracking only `data` keeps the skipped queries from re-rendering
  // Home on staleTime or refetch status ticks.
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

/** Channels to follow while nobody saved anything: a press saves one, and its newest stands in New. */
export function FollowRow() {
  return (
    <Shelf title="Follow channels">
      {channels.map((channel) => (
        <li key={channel.url} className="flex shrink-0">
          <Channel channel={channel} />
        </li>
      ))}
    </Shelf>
  );
}

function Channel({ channel }: { channel: Omit<ProviderItem, "id"> }) {
  const { credentials } = useShell();
  const { connected } = useSessionGate();
  const client = useQueryClient();
  const removals = useRemovals(credentials);
  const favorites = useQuery({ ...providerFavoritesQuery(credentials), enabled: connected });
  const saved = favorites.data?.favorites.find((item) => item.url === channel.url);
  const follow = useMutation({
    mutationFn: async () => {
      if (saved) return removals.fromFavorites({ kind: "provider", item: saved });
      await apiSend(credentials, "/api/providers/favorites", { item: channel });
      await client.invalidateQueries({ queryKey: ["providers"] });
    },
    onError: (error) =>
      failed("Couldn't follow", error, {
        about: channel,
        retry: () => follow.mutate(),
      }),
  });
  const Sign = saved ? Check : Plus;
  return (
    <Button
      variant="ghost"
      data-media-tile
      aria-pressed={!!saved}
      aria-label={`Follow ${channel.title}`}
      className="grid h-auto w-36 content-start justify-stretch gap-2 rounded-md p-0 text-left whitespace-normal aria-pressed:bg-transparent"
      onClick={() => connected && !follow.isPending && follow.mutate()}
    >
      <span data-tile-art className="block aspect-square overflow-hidden rounded-full">
        <MediaArtwork
          thumbnail={channel.thumbnail}
          title={channel.title}
          className="size-full object-cover"
        />
      </span>
      <span className="truncate text-center text-body font-medium">{channel.title}</span>
      <span
        className={
          saved
            ? "flex h-control items-center justify-center gap-1.5 text-body font-normal text-muted-foreground"
            : "flex h-control items-center justify-center gap-1.5 rounded-full bg-secondary text-body font-normal"
        }
      >
        <Sign aria-hidden="true" className="size-4" />
        {saved ? "Following" : "Follow"}
      </span>
    </Button>
  );
}

/** A link from anywhere else, handed to Search, which says what it is and plays it. A TV has no clipboard. */
export function LinkField() {
  const router = useRouter();
  const [link, setLink] = useState("");
  if (isTvPresentation()) return null;
  const open = (text: string) => {
    const query = text.trim();
    if (query) void router.navigate({ href: searchLocation({ query, source: "All" }) });
  };
  return (
    <form
      className="max-w-xl"
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        open(link);
      }}
    >
      <Input
        aria-label="Paste a link"
        inputMode="url"
        enterKeyHint="go"
        autoComplete="off"
        placeholder="Paste a link from YouTube, Spotify…"
        className="h-(--control-height-lg) px-4"
        value={link}
        onChange={(event) => setLink(event.target.value)}
        onPaste={(event) => {
          const text = event.clipboardData.getData("text");
          if (URL.canParse(text.trim())) open(text);
        }}
      />
    </form>
  );
}
