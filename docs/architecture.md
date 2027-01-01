# Architecture

Couch is one Electron app. **Core** (`src/server`, Node) owns the Playbacks,
authorization and persistent state (`couch.sqlite`). It runs Kit's sources on
one Effect runtime (`src/server/runtime.ts`), disposed when Core shuts down. The client (`src/client`,
React) is the same UI on the TV, the desktop window and phone browsers. A remote
never resolves private playback URLs or becomes another playback authority.

## Modes

A computer that never chose hosts its own Couch, puts it on the network and shows
its QR code (`src/client/session/first-choice.ts`,
`src/client/sections/shell/FirstRun.tsx`). One that chose before, as after Forget
or **Use this computer**, goes on the network only when somebody presses **Share
on network**. Changed there or in **Settings → This computer**
(`operating-mode.json`):

- **Full** (`"local"`): Main starts Core in an Electron `utilityProcess` and the
  window loads Core's UI from `http://localhost:<port>`.
- **Client** (`"remote"`): Core stays stopped and the window loads the other
  Couch's own UI, so both run the same build. It pairs like any browser and pins
  that Couch's certificate key (`pins`), so it shows no warning.

Main and Core talk over the parent port (`ready`, `addresses`, `display`,
`renamed`, `shutdown`, `tvMode`). The preload (`app/preload.ts`) exposes
`window.couchApp`: the mode choice, `deviceName`, the host token (Full mode,
localhost page only), the interface size and TV presentation.

## Devices, pairing and rights

- A Device has one name for every Couch it joins. The app's name is the
  `installation` name in `couch.sqlite`, written by Main (`app/device-name.ts`)
  whether or not Core runs; a browser keeps its own in storage.
- A TV pairs without typing (`src/server/tv-pairing.ts`): it asks
  `POST /api/pair/tv`, the host or an admin approves its code, and the TV polls
  for its token. A device that's already paired can't ask.
- Settings that change the Couch for everyone accept the host or an admin, and
  writes recheck the role after reading the body. When a device turns off the
  sharing or HTTP its own request uses, Core replies first (`afterResponse` in
  `src/server/http.ts`).
- A client Device consents separately to sharing its screen and its speakers. Its
  page turns both on as it pairs, unless somebody chose before
  (`shareOncePaired`, `src/client/session/device-id.ts`), and shows the switch on
  the page that follows (`/welcome`). A Device that never said so shares nothing,
  as one paired before that. The choice belongs to the device
  (`<data>/device-sharing.json` in the app, origin storage in a browser). In the
  app a pairing shares with that Couch alone until somebody chooses, which then
  holds for all. Core accepts changes only from that device's own connection. Core
  rechecks consent after resolving a source and before an mpv fallback. Sharing
  never grants update or restart rights.
  A window sees a Playback's title only while its Device may control that Playback.

## LAN and certificates

The LAN reaches Core over HTTPS with a self-signed certificate (`<data>/tls`),
so browsers get a secure context for WebCodecs and Wake Lock. Browsers don't
register a service worker over a self-signed certificate.
Plain HTTP on the same port serves only this machine; the LAN is redirected to
HTTPS. Reissued certificates keep their key so client pins survive. An HTTPS page
can't load `http://` media, so Pass-through relays those streams. See
[LAN address](lan-origin.md).

## Playbacks

Many Playbacks run at once (`src/server/session.ts`, one session each). A
Playback is a queue, current item, position, pause, speed and tracks, plus its
outputs: each Device's `Output { picture, sound }`. A Device's outputs serve one
Playback at a time.

- **Where Play goes** (`playsOn` in `hub.ts`, `SessionState.playsOn`): the Device
  each Device chose, also an idle one, else itself while it's online, else the
  Couch computer. Play on, Move here and the `playsOn` action choose it; what a
  window looks at never does, nor does a shared source's Play on. It's kept in
  the `device_plays_on` table. While the chosen Device is offline, private or
  unpaired, Play goes to the default and `playsOn.missing` says why. An open
  Remote's Play goes to its TV.
- **Where Queue goes** (`queued`): to what the window shows, if that plays, or is
  paused, on a Device that's online. Only when it shows nothing like that, to what
  the house hears (the Couch computer's Playback, else one waiting for a Device, else
  the newest running one that isn't on somebody's own Device alone), else to what was
  stopped there, waits or is offline, else to such a list anywhere, else to a new Up
  next where its Play goes, or on the Couch computer if it chose no place. It never
  goes to a share that waits, as nobody hears a song there. The window then looks at
  the list it added to. A TV and an open Remote queue on what they look at.
- **What a window looks at** (`lookedAt`): `views` keeps two Playbacks for each
  Device, what it _had_ (it plays there or did last) and what a person there
  _picked_ (chose, started elsewhere or added to). The pick goes first while it
  plays on a Device that's online, or waits for one. Once it's stopped, ended or
  offline it's over for good, whatever plays there next. Then comes what plays on
  the Device, whoever played it there, then what it had: stopped and empty for its
  Undo, playing where it moved, or waiting. A new Play that goes on with a stopped
  Playback takes it out of every other Device's view. Without any of it a window
  shows nothing, and what others play is under Playing now. Who leaves a Live, or is
  removed from it, no longer has it.
- A Device that has played, picked and stopped nothing since Core runs, as a phone
  that just opened Couch, has no such entry. It looks at where its Play goes, else at
  what the house hears; a TV doesn't do the latter. A connection that breaks off or a
  second window changes nothing: they are the same Device.
- Any TV can go on with what waits. A share that waits asks only on the Device that
  shares it and where it was; AirPlay asks on all.
- Remote and its Up next look at their TV only while open; what the Device looks at
  stays as it is underneath. A restart restores queues without outputs; Resume of the
  item a queue stopped at goes on with that queue.
- A listener's ordinary Play on its own Device leaves the Live, as Play on does.
- **Play on** isolates the Devices it names, each with picture, sound or both, in
  one Playback; it's refused, changing nothing, unless every one of them allows
  it. Ordinary Play keeps the mix of the Device it goes to; once a split left
  nobody online for its picture or sound, that Device plays everything it may. REST names them as
  `?on=<id>`, once per Device, with `.picture`, `.sound` or both; without them it
  plays everything it may.
  Move here (`solo`) is refused, changing nothing, while another device's private
  output would stay behind.
- `arrange` sets what a Playback plays on as a whole, as Sound here does: each
  Device named plays the picture, the sound or both, and the others leave. Core
  checks the rights to all that changes first, and refuses it whole.
- A **group** (`device_groups` table, `SessionState.groups`) is a list of outputs saved under
  a name, for everybody who uses this Couch. Any paired Device saves, changes and removes
  one, as it gives nobody a right on its Devices: Play on and `arrange` play on it, and
  check those. Who joins or leaves what plays there doesn't change it. A change names only
  what changes, so two people who change one at once each keep theirs. A Device that is
  forgotten leaves its groups, and one left with a single Device goes.
- Commands for outputs and transport can name a Playback by its id, whatever the
  controller looks at. Core checks the actor's rights on that Playback and
  refuses a private one; without an id they act on the one in view.
- A Device owns one volume and mute (`devices` table). The Playback's
  **Volume** scales the sounding devices the actor may control, so the loudest
  reaches the chosen level. On the Linux TV, volume and mute are the system's.
  While a finger moves a volume (`moving`), only the speakers hear of it, the
  Linux TV's excepted; the last one is saved and told to every window.
- A Device also owns its Bass and Treble (`tone`), kept with its volume. Its own
  player, or mpv, plays them as two filters at its end (`src/shared/tone.ts`), alone
  and in a group; Core holds its level back, the more the louder it is, so that what
  they raise isn't cut off. Live, and a share that comes straight from its sender,
  play without them.
  A level v aims at gain v/100, alone or in a group: Core sends the official
  Sendspin player and mpv the number their own curves play at that gain
  (`src/shared/volume.ts`). The Sendspin player takes whole numbers, which cost
  up to 0.3 dB from 10 up and 1 dB below. Alone, a Device whose browser locks a media
  element's volume, as an iPhone's does, plays at the system's volume instead.
- A Playback ends when its queue does. After Stop it keeps the queue for 10 s for
  Undo. Up next is saved in the `playback` table.
- Core decides delivery and programme authority
  ([ADR 0002](adr/0002-playback-delivery-and-authority.md)).
- Each output carries a receiver state while its Playback plays (`Output.state`),
  which the mixer and the sharer's panel show (the mixer calls *behind* and
  *stalled* a weak connection): *joining* until its screen
  plays or its speaker is sent sound; *behind* while the device reports that its
  picture waits for data or its Live speaker keeps losing late chunks
  (`BehindMessage`); *stalled* while Core held its speaker's sound back, or heard
  nothing from it (not even its clock-sync requests) for over 10 s, in most of
  the last five seconds; *relayed* while it gets the media through Core;
  *can't play* with the reason.

## Home

Which rows Home shows, and in what order, is the house's (`src/server/home.ts`,
`src/shared/home.ts`): one list in `couch.sqlite`, the same on every screen. A
change names the row it is about (`HomeChange`), so two people who edit at once
each keep theirs, and Undo is a change like any other. A browser that kept a Home
of its own before that brings it once (`bringHome`): its shows join, and a row
stays hidden only if no device that came showed it.

**Continue** (`src/server/continue.ts`) holds what somebody left after its first minute, and
the episode after one that was finished. A series has one place there: its latest play says
where it was left, so older leftovers of it don't show, and one without a next episode
goes. An item counts as played once it gets past 0:00. What was finished before Couch
kept the next episode gets it once, when a Home first asks: at most as many series as
Continue shows, one after the other. If a site doesn't answer, Core tries once more
after its next start.

**Saved** is four tables in one order (`src/server/saved-order.ts`): the lowest
`position` first, whichever table holds it. The lists' stand in a table of their own,
so that an older Couch can still write its lists. What is saved goes on top. A move says
which neighbour it goes past, not a whole order, so two people who move things at
once each keep theirs; the rows it passes take each other's positions, so what is
out for Undo keeps its own. Home's Saved row reads the same order, without
channels, stations and what was watched: a film or video seen to the end after it
was saved (`src/server/watched.ts`). One saved as it played, or once it was seen,
stays in its place.

**New** (`src/server/newest.ts`) is the newest from saved channels, artists, shows,
series and programmes, and from up to twelve that nobody saved but the house played at
least three things of this month (`src/server/often-played.ts`, worked out from Played
once an hour, so an hour adds twelve pages at most). Each is read at most once an hour,
four at a time, only while a Home is open; one that fails keeps its last answer. An item
is new from the day its source gives (YouTube's feeds, Twitch, SoundCloud, Mixcloud, Radio
archives). Without one (Bandcamp, RaiPlay, StreamingCommunity, and YouTube's Videos while
its feeds are down) it is new from when Core first saw it, and a page's first read only remembers what is there. A
real date wins once it comes.

## Rendering

Every Device renders the same way (`src/client/session/renderer.ts`). Core sends
`{ type: "player", command }` over the Device's WebSocket and listens only to the
tab it chose (the newest one). The Device fetches the source itself:

- Kit's `createPlayer` plays it. Core's `load` is the one channel of its mix, each
  later command changes that channel, and the reports are what the player says of
  it. The player tries nothing again by itself: Core decides that.
- The player, synced sound and live sharing load apart from the first page
  (`src/client/session/parts.ts`): at once in the app and on a TV, ahead of the
  first Play on a Device that controls itself or shares its screen or speakers, and
  otherwise when Core sends something to play. While there is a Live nothing loads
  ahead but what plays it: a crowd that opens Couch at once would hold up the sound
  of all who listen. That part a page somebody looks at loads once it's idle (Safari
  can't tell: there it loads at once), also on a phone that is only a remote. A
  phone's page starts its Worker too, which opens no connection before the press.
  Until the player is there, the page tells Core that an item loads, or why it can't
  (`player-connection.ts`).
- In an item's last 20 seconds Core looks up what comes next, prepares its whole
  load under the ID it will play with, and sends it as `next`: the player has it
  ready, silent, and nobody else hears of it. Once the current item has ended Core
  sends the load itself. A press, another order or another Device drops what was
  made ready. A film, a station and an item with a saved place start at their turn.
- YouTube's separate audio is the clock its picture follows, so the audio delay
  moves the picture. Couch-hosted HLS uses hls.js (native HLS as fallback); direct
  cross-origin HLS prefers native, because provider segments may not allow CORS.
  Raw MPEG-TS uses mpegts.js; in a group with a screen, Core repackages it once
  into HLS with FFmpeg, copying its packets (`ts-repack.ts`), and every screen
  and Core's sound read that playlist. The app preloads hls.js while idle.
- The quality is the screen's, not the presser's: each Device keeps the one chosen for
  it and tells the others through Core (`screenQuality`, `DeviceSummary.quality`), and
  Play and Queue ask for that of the Device that will show the picture
  (`src/client/video-quality.ts`). Until somebody chooses, that is 1080p, and the best
  on a TV with 2160 lines that says it plays 4K smoothly
  (`mediaCapabilities.decodingInfo`). An item that moves on keeps the quality it has.
- VP9-capable Devices prefer VP9 and Opus; others need H.264 and AAC. YouTube
  quality caps the smaller dimension, so portrait Shorts work. A cap plays the
  tallest format at or under the cap in the site's preferred language (a site's
  quality only breaks a tie at one size); otherwise the closest size above it.
  Best selects the highest compatible quality. Core builds the quality labels
  from the available formats and the chosen playback route (for example 1080p60 or
  720p; "Up to 1080p60" on a capped HLS master). Choices that reach the same one
  show once, as the strictest; an item whose formats name no size offers no
  choice.
- In the app, Main caps googlevideo's open-ended `Range` requests at 10 MB,
  because YouTube sends those at about playback speed.
- A browser that needs a gesture plays muted and shows "Tap to hear"; any tap
  will do. A Device that has only the sound waits for it.
- A station or a live stream pauses like anything else and resumes at its live
  edge: the Device loads it again (mpv loads the channel again), and synced
  sound's FFmpeg starts again near the live edge, as it does when it first
  starts. A picture following synced sound keeps that sound's clock.

**Pass-through** (`src/server/pass-through.ts`): at Play, Core tries each stream
with the Device's Origin and User-Agent and relays only what fails there but
works for Core (Twitch answers 403 to a browser on a LAN origin). HLS playlists
are rewritten so nested playlists go through Core; nothing is transcoded. Relay
addresses are signed for one Playback. When a source keeps failing to send a piece
of a finished item, the page plays another quality, and with none left Core says
that the item doesn't play.

**mpv** (`src/server/mpv.ts`): IPTV channels with codecs Chromium can't decode
(MPEG-2, AC-3, E-AC-3, MP2) play in mpv on the Core machine. mpv comes from
`PATH`, or from mpv's GitHub releases on macOS and Windows; Intel macOS 13–14 need
a compatible copy on `PATH`, because the official build needs macOS 15.

## Synced sound (Sendspin)

When a Playback has sound on several Devices, Live audio, Audio input or
AirPlay, its sound is **Synced** (`src/server/sendspin.ts`,
`src/server/scheduled-audio.ts`). Core serves `/sendspin` with the unmodified
Sendspin Node SDK behind Couch token authorization, and the client plays it with
Couch's own AudioWorklet player on the connection, clock and decoding of the
official SDK (`@sendspin/sendspin-js`). Phones, and pages on Couch's plain HTTP
address, play it with the SDK's own player ([Live audio](live-audio.md)).

- For ordinary media, one FFmpeg per Playback decodes the audio once and encodes
  once per wire format: Opus in 60 ms packets, or 100 ms PCM chunks for players
  without Opus (Firefox). Captured sources (Live, audio inputs, AirPlay) have one
  encoder per source with 5 ms Opus frames and 5 ms PCM chunks ([Live audio](live-audio.md)). Every speaker gets the same timestamped chunk and applies its own
  volume and delay.
- Pause, seek and speed restart FFmpeg where the Playback is.
- What comes next (`next`) gets an FFmpeg of its own, which decodes its first
  seconds. The item that plays sends them right behind its own last sample, on the
  same streams, as early as the speakers need a start. The title and the clock turn
  400 ms before its first sample. If something else comes next by then, Core takes them back
  (`stream/clear` with `from_timestamp`), and nobody loses anything of the current
  item. What comes instead starts at its turn, as does one that isn't decoded in
  time or follows an item that breaks off. A page that shows the current picture
  loads the next one early, too, as a Device that plays alone does.
- A Device that hears the group and is left alone keeps it, with its seek and speed,
  until it pauses or something needs another load: the next item, FX, a move, or a
  station's compressor. Then it plays the item itself. One whose tab already plays the
  item muted beside the group opens that sound instead.
- Screens showing a synced picture fetch the video themselves, play it muted and
  follow Sendspin's clock with the player's `follow`: small drift by playback
  rate, a large one by one seek into buffered picture. A picture with no data where the sound is
  waits a little ahead for the clock instead of chasing it.
- For an endless URL stream (Twitch or YouTube live, Live TV; Live audio captures
  are separate, see [Live audio](live-audio.md)) the position is the source's own
  timestamp (`-copyts`), which hls.js maps onto each screen's timeline per
  discontinuity. FFmpeg starts where hls.js starts a picture (`HOLD-BACK`, else
  three target durations from the end), which gives it that much audio in hand. A
  gap of up to three minutes, such as a Twitch ad FFmpeg drops, plays as silence and
  the clock runs on; audio that arrives after its time is dropped.
- That mapping has limits: during a Twitch ad each screen shows its own ad; after
  an encoder restart sends timestamps back, pictures can run off the sound by that
  jump; native HLS pictures follow only play and pause.
- Web media on HLS, except YouTube's checked formats, plays its master: each Device
  adapts to its link, capped at the chosen quality, and Core decodes an audio-only
  rendition when there is one. hls.js's MediaCapabilities check is off, since its
  "not smooth" guess bars every level above 30 fps (Twitch's 720p60 and 1080p60);
  its dropped-frames cap is on, so a Device that can't decode a level steps down.
- Clock agreement doesn't measure physical alignment: test real speakers and use
  the per-device delay where hardware adds latency.
- Shutdown waits for the audio worker and its encoders, with a three-second
  graceful budget.

See [Live audio](live-audio.md).

## Shared screens and inputs

Live publications belong to the publishing Device's session and end with it;
AirPlay sources belong to Core and end when the sender leaves.
Direct playback attaches a WebRTC MediaStream to the receiver's video element.
The publisher sends one stream to the relay helper's forwarding job
(`couch-relay forward`, Pion WebRTC, `src/server/live-forward.ts`), which passes
its H.264 and Opus packets to every receiver without decoding them; without the
bundled helper, or when the publisher can't reach it, each receiver connects to
the publisher. Core relays signaling only between the exact connections, and ICE
servers (including TURN) go only to paired devices. Only In sync, or for a receiver that
couldn't connect directly, does Core ask the publisher for a MediaRecorder upload
and turn it into rolling HLS with FFmpeg (`src/server/live-stream.ts`)
([ADR 0001](adr/0001-live-inputs-play-over-webrtc-unless-in-sync.md)).

For Live audio, Main owns capture outside the window's event loop: native Mac
inputs use the bundled PortAudio helper, browser inputs a hidden capture page.
A native input's sound goes from the helper to Core through its own utility
process (`app/native-input-process.ts`), never through Main, so a busy Main
doesn't stop it; Main keeps the microphone grant and drives that process.
Screen and window capture take resolution and 30/60/120 FPS targets
(`defaultLiveFrameRate`, `src/shared/live-input.ts`). See
[Share a live device](live-inputs.md).

On Linux, an admin can turn on an AirPlay receiver ([Receive AirPlay](airplay.md)).

## Helpers

Core manages FFmpeg and mpv in `src/server/helpers.ts`.

- Core checks FFmpeg at startup. Native playback can request mpv.
- Core uses a compatible copy from `PATH` or downloads a verified build to
  `<data>/helpers/<name>/<version>`. It checks SHA-256 and runs the binary
  before switching. FFmpeg comes from Martin Riedl (macOS, Linux) and BtbN
  (Windows). Core sets `SSL_CERT_FILE` for builds with their own OpenSSL.
- Daily checks cover selected helpers. Core records the selected versions in
  `<data>/helpers/status.json`.

## Updates

The update UI coordinates this app, its server and that server's connected
apps through the update bridge. Its batch record lives in browser storage, not
on the server. It updates media tools first, confirms each connected app's
version before restarting the server, and restarts this app last. Manual
installs recheck playback first unless the user chose to interrupt it.

## Logs

Core prints one line per event with an ISO timestamp; the app keeps them in
`<data>/logs/couch.log` with Main's own failures. Each run starts afresh and
keeps the previous run as `couch.1.log`; a run past 5 MB rotates to
`couch.log.1`. Sources appear only by host, because URLs can carry tokens.

## Browser remote

Phones and laptops use Couch as a PWA (`vite-plugin-pwa`; navigation fallback
covers only frontend routes). `src/client/register-sw.ts` registers `/sw.js` only
in production browsers with a secure context, never in the app window. Nothing
keeps a backgrounded page alive, so the client relies on reconnecting. A page in
sight asks Core for a sign of life (`src/client/session/alive.ts`), since a network that
died can leave its connection open for minutes. **Keep the
screen awake while playing** holds a Screen Wake Lock while this device plays.

## Build

```
src/client     -- Vite -->               dist              (served by Core)
src/main.ts    -- Bun.build node -->     build/core.mjs    (Core)
src/server/audio-worker.ts -- Bun.build node --> build/audio-worker.mjs (Core's audio worker)
app/main.ts    -- Bun.build -->          build/main.mjs    (Electron main)
app/native-input-process.ts -- Bun.build --> build/native-input.mjs (native input reader)
app/preload.ts -- Bun.build -->          build/preload.cjs (sandboxed preload)
```

electron-builder packages only those files, `dist` and the icons (`build` in
`package.json`); the app ships no `node_modules`. `bun run dev` runs Core under
`node --watch` and Vite on port 1420, proxying the API to Core on 4100.
