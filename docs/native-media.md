# System media controls

The app window's title is `Couch · instance · current item`, falling back to
`Couch · instance`; the page sets `document.title` and Electron shows it.

Couch feeds the [Media Session API](https://developer.mozilla.org/docs/Web/API/Media_Session_API)
from the session state (`src/client/session/media-session.ts`): title, artist
(the programme's host, the song's artist or the channel), album (the station or
the series) and artwork, playback state and position, and play, pause, stop,
next and seek handlers that run the existing session actions. Chromium maps it
to macOS Now Playing, the Windows media controls and Linux MPRIS, but only while
one of the page's media elements holds sound. Synced sound and Live play through
Web Audio, which drops out as soon as it pauses, so a silent element at volume 0
(no audio stream, so the computer can still sleep) holds the page's place and
follows Play and Pause. An item this Device hears through the player's own
element, without the compressor, needs none. It runs on a Device that plays the
Playback and in the desktop app, which also shows a Playback its window controls
on another Device; a phone or a browser tab that only controls doesn't claim the
system's audio. A station or a share reports a zero-length position, as Chromium
does when it knows none. On Android Couch turns the silent element up while
Live is heard, so that Chrome doesn't freeze the page out of sight in a long
silence, and for ten minutes without a connection. Another tab's sound pauses
that element, so it starts again when the person comes back to Couch
(`src/client/session/now-playing.ts`).

The desktop app's tray (`app/tray.ts`) leaves what plays to Now Playing. It
shows the Couch's name, its connection and Share on network, then **Open
Couch**, **Pair a device…** for an admin while Share on network is on,
**Settings…**, what this window shares and where with **Stop sharing** (its icon
gains a dot meanwhile), the update state (checking, downloading with its
progress, installing) with **Check for updates** or **Restart to update**, and
**Quit Couch**. The page reports its part through the preload bridge
(`trayStatus`) and handles the actions that open its pages (`onTrayAction`). A
page from an older Couch, joined as **Another Couch**, has neither: the tray
then shows no status or **Pair a device…**, and **Settings…** does nothing.

The idle player and TV cursor hide with `html[data-cursor-hidden]`. In the app the
player's full screen is the window's own (`couchApp.fullScreen`), so its button
agrees with the system's green button, menu and shortcut; a browser tab uses the
page's Fullscreen API. Leaving the player leaves a full screen it entered.
