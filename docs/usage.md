# Using Couch

Couch plays internet media on a TV or computer. Phones and laptops on the same
network join it to choose what plays, play it themselves, or share their own
screen or sound.

## Sources

- **Online video and music** includes YouTube search, channels and playlists,
  Twitch, RaiPlay, public Bandcamp albums, tracks and fan collections,
  SoundCloud tracks, sets and profiles, and Mixcloud. These work directly
  through Kit. Another link plays when it is a media file, or when its page's
  HTML has exactly one player: a single playable file in an audio or video tag,
  or one embedded YouTube video. Any other link shows **This website isn't
  supported**. A
  website that doesn't answer shows **The website did not respond. Try again
  shortly.** with **Try again**.
- **Spotify** search and track, album, playlist and artist links, each track
  played from its YouTube match. See [providers](providers.md).
- **StreamingCommunity, 123MoviesFree, AnimeSaturn and AnimeUnity** catalogues.
  Couch follows StreamingCommunity when its address moves through a redirect or
  its published address pages; otherwise an administrator sets the new address
  in **Settings → Sources**. See [providers](providers.md).
- **Radio**: avoid radio, M3U radio playlists and Radio Browser search. While a
  station plays, **Identify song** recognizes a short excerpt
  ([song recognition](radio-recognition.md)).
- **AirPlay** sound from Apple devices, on a Couch that runs on Linux
  ([Receive AirPlay](airplay.md)).
- **Live TV**: M3U playlists with an optional XMLTV guide, in
  **Settings → Sources → Live TV**. Channels that need custom headers or DRM are
  skipped.

Local files, media folders, the music library and Jellyfin were removed.

## What plays where

A Couch app hosts with **This computer** chosen and joins with **Another Couch**.

| Source | Couch app hosting | Couch app joining | Desktop browser | Phone browser | Linux TV | Synced sound on several devices |
|---|---|---|---|---|---|---|
| YouTube videos, channels, playlists | Yes | Yes | Yes | Yes | Not tested | Yes |
| Twitch live and videos | Yes | Yes | Yes | Yes | Not tested | Yes |
| RaiPlay live and replays | Yes | Yes | Yes | Yes | Not tested | Yes |
| SoundCloud and Mixcloud | Yes | Not tested | Not tested | Not tested | Not tested | Not tested |
| Bandcamp | Yes | Yes | Yes | Yes | Not tested | Not tested |
| StreamingCommunity | Yes | Not tested | Yes | Not tested | Not tested | Not tested |
| 123MoviesFree | Not verified | Not verified | Not verified | Not verified | Not verified | Not verified |
| AnimeSaturn and AnimeUnity | Not verified | Not verified | Yes | Not verified | Not verified | Not verified |
| Radio | Yes | Yes | Yes | Yes | Not tested | Yes |
| Live TV, H.264 (HLS or MPEG-TS) | Yes | Not tested | Yes | Not tested | Not tested | Yes |
| Live TV, MPEG-2, AC-3, E-AC-3 or MP2 | Yes, in its own window | Host only | Host only | Host only | Not tested | Host only |

- Live TV in MPEG-2, AC-3, E-AC-3 or MP2 plays only in mpv on the computer that
  hosts Couch. HEVC plays where the device decodes it.
- Items that need DRM or sign-in can't play.
- Safari, Firefox, iPhone and iPad aren't verified. iOS ignores a page's volume,
  so on an iPhone only Mute or a volume of 0 changes what you hear.
- A browser can't install Couch as an app over the self-signed certificate; use
  **Add to Home screen** instead.

## Connect a phone

1. On the playback computer choose **Host on this computer**, turn on **Share on
   network** in **Settings → Devices & network**, then choose **Pair a device**.
2. On the phone, scan the code or open the address shown. Continue past the
   browser's "not private" warning, name the device and enter the six-digit
   code. The first device you pair becomes the admin.
3. To pair a TV, open Couch on it and scan its QR code with an admin phone (or
   open the address it shows), check the code matches and choose **Pair**.

## Administrator access

Administrators manage the whole Couch from any paired device: devices, network
sharing, the live relay, TV mode, sources, hardware and updates. Controllers
browse and play. If no paired device is admin, **Settings → Devices & network**
on the host shows a one-use code under **Make a device the admin**.

To recover admin access without the host's screen, quit Couch on the host, then
start it again with a fresh secret (32–256 hex characters) and enter that under
**Admin code** on a paired device within ten minutes. In Bash, from a source
checkout (the installed app reads the same variable when started from its
executable):

```bash
read -rsp 'Recovery secret: ' COUCH_ADMIN_RECOVERY_CODE   # e.g. from openssl rand -hex 32
export COUCH_ADMIN_RECOVERY_CODE
bun run app
unset COUCH_ADMIN_RECOVERY_CODE
```

## Install

Download Couch or Couch Preview from
[releases](https://github.com/avoid-quest/couch/releases); it updates itself
afterwards. On a Mac choose Apple Silicon (`-arm64.dmg`, macOS 14+) or Intel
(`-x64.dmg`, macOS 13+); system audio sharing needs macOS 14.2.

Couch isn't notarized, so before the first launch on a Mac run once
(`Couch Preview.app` for the preview):

```sh
xattr -dr com.apple.quarantine /Applications/Couch.app
```

On Windows, SmartScreen asks **More info > Run anyway** the first time.

The installed app keeps its data in `quest.avoid.couch` under the platform's
data directory: `~/Library/Application Support` on macOS, `%APPDATA%` on Windows,
`$XDG_DATA_HOME` (`~/.local/share`) on Linux. Its log is `<data dir>/logs/couch.log`,
with the previous run in `couch.1.log`; both hold Main's and Core's output.

## Run from source

```sh
bun install --frozen-lockfile
bun run app       # builds and starts the app with data in .data
bun run dev       # browser-only loop: Core under node --watch, Vite on port 1420
```

`COUCH_DATA_DIR` and `COUCH_PORT` (default 4100) select another data directory
and port. The installed app also uses 4100, so give a source run its own port
while it runs. `bun run package` builds installers into `.artifacts/app`; see
[checks and releases](ci.md).

## Optional error reporting

**Settings → This device → General → Send error reports** starts off. The desktop
preference covers the app, its window and the Core it runs. Only this computer's
own Couch page can turn it on; another Couch shown in the app can only turn it
off. A browser keeps its own preference per Couch origin. Turning it off stops
new reports.

Sentry receives exception messages, stack frames, the Couch release, runtime
and OS versions, and generic startup logs. The app also reports the failures it
handles: a playback that fails on any device it hosts, with the media's
hostname but not the device's name, and Main's own errors, such as Core
stopping or an update that fails. Reports leave out network addresses, and
answers a website gives on purpose (offline, region, sign-in, removed, DRM).
Sampled traces include route names, timings and performance details such as
memory, processor count or connection speed. Couch redacts recognizable
credentials and paths from error messages. Free-text errors can still contain
private details, including a media hostname.

Request bodies, cookies, request headers and URL query values are excluded
from reports. Session Replay, screenshots, native crash dumps and breadcrumbs
are off. The three projects use Sentry’s German region. Sentry sees the
sending IP and can see the browser origin when it receives a report. IP storage
is disabled and a project rule removes IP-derived city, region and country.
