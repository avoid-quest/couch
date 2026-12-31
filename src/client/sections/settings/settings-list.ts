import { useMemo } from "react";
import { useSessionGate } from "@/session/session-context";
import { canSetReporting } from "@/error-reporting";
import { couchApp } from "@/session/native-context";
import { isMistyped } from "../../../shared/search-words";
import type { ConnectionDetails } from "../../../shared/devices";
import type { SettingPlace } from "../../../shared/settings-pages";
import { pageLabel, useCanOpen, useHasTv, useSettingsScope } from "./settings-scope";

/** Who looks for a setting, and what this device and its Couch have. */
type Viewer = {
  administrator: boolean;
  /** This device runs the Couch. */
  host: boolean;
  tv: boolean;
  canCapture: boolean;
  /** No admin is left, or a recovery code waits. */
  canClaim: boolean;
  /** A TV shows this Couch, its own or one that joined. */
  hasTv: boolean;
  couch: ConnectionDetails | null;
};
export type Setting = {
  /** Its row's name on the page, which is how the page finds it. */
  label: string;
  page: SettingPlace;
  /** What else people call it. */
  words: string;
  /** Under its page's Advanced. */
  advanced?: true;
  /** Where not everybody who can open its page has it. */
  has?: (viewer: Viewer) => boolean;
};

const inApp = !!couchApp;
const admin = ({ administrator }: Viewer) => administrator;
const linux = ({ couch }: Viewer) => !!couch?.systemAudio;
const managed = ({ couch }: Viewer) => couch?.lanError !== undefined;

/**
 * Every row of Settings, for its search. A row that is new, gets another name or moves needs that here, too: without an
 * entry nobody finds it, and with a name that isn't on the page the search leads only to the page.
 */
export const settings: Setting[] = [
  { label: "Name", page: "device", words: "rename call device" },
  {
    label: "Let others play here",
    page: "device",
    words: "share speakers screen sound picture private cast lend",
    has: ({ host }) => !host,
  },
  {
    label: "Text size",
    page: "device",
    words: "font bigger larger zoom letters read eyes",
    has: ({ tv, administrator }) => !tv || administrator,
  },
  {
    label: "Keep the screen awake while playing",
    page: "device",
    words: "sleep dim dark lock off",
    has: () => !inApp,
  },
  {
    label: "Share screen or sound",
    page: "device",
    words: "cast mirror window",
    has: ({ tv, canCapture }) => tv && canCapture,
  },
  {
    label: "Couch",
    page: "device",
    words:
      "connection switch another join forget leave unpair sign log out host this computer server address",
  },
  { label: "Version", page: "device", words: "about number" },
  { label: "Quit Couch", page: "device", words: "close exit stop", has: () => !!couchApp?.quit },
  {
    label: "Show Share in the header",
    page: "device",
    words: "hide button screen",
    advanced: true,
    has: ({ canCapture }) => canCapture,
  },
  {
    label: "Sample rate of a Live input",
    page: "device",
    words: "audio capture khz microphone mixer",
    advanced: true,
    has: ({ host }) => host && inApp,
  },
  {
    label: "Send error reports",
    page: "device",
    words: "crash privacy sentry data",
    advanced: true,
    has: () => canSetReporting,
  },
  {
    label: "Logs",
    page: "device",
    words: "debug problem support",
    advanced: true,
    has: ({ tv }) => inApp && !tv,
  },
  { label: "Edit Home", page: "home", words: "rows shelves order hide show move sections" },
  {
    label: "Pair a device",
    page: "devices",
    words: "add new phone tv computer connect join invite guest qr code",
    has: admin,
  },
  {
    label: "Name of this Couch",
    page: "devices",
    words: "rename call",
    has: ({ administrator, host }) => administrator && !host,
  },
  {
    label: "All devices",
    page: "devices",
    words: "make admin remove forget role paired duplicates",
  },
  {
    label: "Admin code",
    page: "devices",
    words: "become recovery claim",
    has: ({ canClaim }) => canClaim,
  },
  { label: "Subtitles", page: "playback", words: "captions cc language translate" },
  { label: "Audio language", page: "playback", words: "spoken dub voice translate track" },
  { label: "Video quality", page: "playback", words: "resolution 4k hd 1080p 720p data picture" },
  { label: "Autoplay", page: "playback", words: "continue next automatic series album" },
  { label: "Speed", page: "playback", words: "faster slower rate", advanced: true },
  {
    label: "Ask every device where a shared source plays",
    page: "playback",
    words: "choose share",
    advanced: true,
    has: admin,
  },
  {
    label: "Live TV",
    page: "sources",
    words: "iptv channels m3u list guide xmltv epg",
    has: admin,
  },
  { label: "Radio playlists", page: "sources", words: "stations m3u list guide", has: admin },
  {
    label: "Hide titles with these words",
    page: "sources",
    words: "block filter mute hidden items show again spoilers kids",
  },
  {
    label: "StreamingCommunity",
    page: "sources",
    words: "films series site address moved",
    advanced: true,
    has: admin,
  },
  {
    label: "Sound output",
    page: "tv",
    words: "hdmi speakers soundbar headphones jack usb no",
    has: linux,
  },
  { label: "Test sound", page: "tv", words: "tone check silent", has: linux },
  {
    label: "Bluetooth",
    page: "tv",
    words: "wireless speaker headphones pair connect",
    has: linux,
  },
  {
    label: "Receive AirPlay",
    page: "tv",
    words: "apple iphone ipad mac cast code password",
    has: ({ couch }) => couch?.airplay === "available",
  },
  {
    label: "Text size on TVs",
    page: "tv",
    words: "font bigger larger zoom letters read eyes",
    has: ({ hasTv }) => hasTv,
  },
  {
    label: "TV mode",
    page: "tv",
    words: "fullscreen kiosk remote",
    has: ({ couch }) => !!couch?.tvModeChangeable,
  },
  {
    label: "Audio delay",
    page: "tv",
    words: "sync lips latency offset sound",
    advanced: true,
    has: linux,
  },
  {
    label: "Start on boot",
    page: "tv",
    words: "login automatic power startup ssh",
    advanced: true,
    has: ({ couch }) => !!(couch?.tvAppliance ?? couch?.tvPresentation),
  },
  {
    label: "Screen",
    page: "tv",
    words: "display monitor hdmi",
    advanced: true,
    has: ({ couch }) => !!couch?.tvPresentation,
  },
  { label: "Share on network", page: "network", words: "wifi lan home ip address" },
  {
    label: "Network address",
    page: "network",
    words: "dns domain host name url",
    advanced: true,
    has: managed,
  },
  {
    label: "Allow HTTP connections",
    page: "network",
    words: "https certificate encrypted warning old",
    advanced: true,
    has: managed,
  },
  { label: "Relay", page: "network", words: "turn webrtc external live", advanced: true },
  {
    label: "Update Couch",
    page: "updates",
    words: "version new upgrade install release check media tools ffmpeg mpv",
  },
  {
    label: "Channel",
    page: "updates",
    words: "preview stable beta",
    advanced: true,
    has: ({ couch }) => !!couchApp?.updates || !!couch?.updates,
  },
];

/** Wi-Fi is one word. */
const wordsIn = (text: string) =>
  text
    .toLowerCase()
    .replaceAll("-", "")
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);

/** Whether each typed word begins one of `words`. Two may be one there, or the other way round: "full screen", "textsize". */
function begin(typed: string[], words: string[], nearly = false): boolean {
  const known = [...words, ...words.slice(1).map((word, index) => `${words[index]}${word}`)];
  const isKnown = (part: string) =>
    [part, part.replace(/(?<=.{3})s$/u, "")].some((form) =>
      known.some((word) => word.startsWith(form)),
    ) ||
    // "love" is one letter from "live", and "black" from "block": only a longer word is surely a slip.
    (nearly && part.length > 5 && known.some((word) => isMistyped(part, word)));
  return (
    !typed.length ||
    [1, 2].some(
      (count) =>
        count <= typed.length &&
        isKnown(typed.slice(0, count).join("")) &&
        begin(typed.slice(count), words, nearly),
    )
  );
}

/**
 * Those where each typed word begins a word of the name, of what else people call it or of its page. A name comes first
 * and a page last: it brings all of its rows.
 */
export function findSettings(
  all: Setting[],
  text: string,
  pageName: (page: SettingPlace) => string,
) {
  const typed = wordsIn(text);
  if (!typed.length) return [];
  const search = (nearly: boolean) => {
    const place = ({ label, words, page }: Setting) =>
      [label, `${label} ${words}`, `${label} ${words} ${pageName(page)}`].findIndex((within) =>
        begin(typed, wordsIn(within), nearly),
      );
    const ranked: { setting: Setting; rank: number }[] = [];
    for (const setting of all) {
      const rank = place(setting);
      if (rank >= 0) ranked.push({ setting, rank });
    }
    return ranked.toSorted((a, b) => a.rank - b.rank).map(({ setting }) => setting);
  };
  const found = search(false);
  // With a letter wrong only where nothing is right.
  return found.length ? found : search(true);
}

/** What a search finds here: only rows this device has. */
export function useSettingsSearch(text: string) {
  const { details, tvPresentation, identity } = useSessionGate();
  const { administrator, host } = useSettingsScope();
  const canOpen = useCanOpen();
  const hasTv = useHasTv();
  const viewer: Viewer = {
    administrator,
    host,
    tv: tvPresentation,
    canCapture: !!navigator.mediaDevices?.getUserMedia,
    canClaim: identity?.authority === "controller" && identity.claimAvailable,
    hasTv,
    couch: details,
  };
  const here = settings.filter(({ page, has }) => canOpen(page) && (has?.(viewer) ?? true));
  // The header's search asks at every draw, also while it is the results that change.
  return useMemo(
    () => findSettings(here, text, pageLabel),
    [text, here.map(({ page, label }) => `${page} ${label}`).join()],
  );
}
