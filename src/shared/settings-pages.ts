// Settings by question. The first two are about the device in hand, the others about the Couch. Who sees which:
// settings-scope.ts.
export const settingsPages = {
  device: { label: "This device", path: "/settings/device" },
  home: { label: "Home", path: "/settings/device/home" },
  devices: { label: "Devices", path: "/settings/couch/devices" },
  playback: { label: "Playback", path: "/settings/couch/playback" },
  sources: { label: "Sources", path: "/settings/couch/sources" },
  "source-iptv": { label: "Live TV", path: "/settings/couch/sources/live-tv" },
  "source-radio": { label: "Radio playlists", path: "/settings/couch/sources/radio" },
  "source-streaming-community": {
    label: "StreamingCommunity",
    path: "/settings/couch/sources/streaming-community",
  },
  tv: { label: "TV and sound", path: "/settings/couch/tv" },
  network: { label: "Network", path: "/settings/couch/network" },
  updates: { label: "Updates", path: "/settings/couch/updates" },
} as const;
export type SettingsPage = keyof typeof settingsPages;

// Earlier addresses, kept for bookmarks, docs and older Couch apps' links.
export const settingsAliases: Record<string, SettingsPage> = {
  "/settings/tv": "device",
  "/settings/appearance": "device",
  "/settings/sources/device-inputs": "device",
  "/settings/device/general": "device",
  "/settings/device/connection": "device",
  "/settings/device/viewing": "device",
  "/settings/device/sharing": "device",
  "/settings/home": "home",
  "/settings/device/discover": "home",
  "/settings/devices": "devices",
  "/settings/connection": "devices",
  "/settings/couch/general": "devices",
  "/settings/playback": "playback",
  "/settings/sources": "sources",
  "/settings/sources/live-tv": "source-iptv",
  "/settings/sources/radio": "source-radio",
  "/settings/sources/streaming-community": "source-streaming-community",
  "/settings/sound": "tv",
  "/settings/couch/sound": "tv",
  "/settings/bluetooth": "tv",
  "/settings/couch/bluetooth": "tv",
  "/settings/display": "tv",
  "/settings/couch/display": "tv",
  "/settings/tv-appearance": "tv",
  "/settings/updates": "updates",
  "/settings/device/updates": "updates",
};

export const settingsPageForPath = (pathname: string): SettingsPage | null =>
  (Object.keys(settingsPages) as SettingsPage[]).find(
    (page) => settingsPages[page].path === pathname.replace(/\/$/, ""),
  ) ?? null;
export const settingsPagePath = (page: SettingsPage | null) =>
  page ? settingsPages[page].path : "/settings";
