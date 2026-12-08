# Track 1 PR bodies (PR 0–20)

Each PR is one commit on `track1/trial`, in this order, off main with PR 0 first. Every body: problem → what changes →
how to see it → tests. "Check" is `bun run check` (fmt, lint, typecheck, knip, unit tests). Run the app with its own
data and port: `COUCH_DATA_DIR=/tmp/couch-t1 COUCH_PORT=4321 bun run app`.

---

## PR 0 — Revert "Redesign Home, the player and Where it plays around a side player in a lit room (#1011)"

**Problem.** #1011 is merged on main but has never been released. The next preview should ship fixes and features
without the UI refresh, which isn't finished.

**What changes.** Reverts bba8e61e (#1011) so the next preview ships without the UI refresh. The refresh continues on
`fix/ux-follow-up-issues`. The tree becomes d106caa5 (#1009, search across sources and radio archives, all kept) plus
#1026's providers doc. The 12 stories #1011 edited go back to the text that matches this code, and GLOSSARY drops
**Group**. No story edit is needed.

**Note for Track 2.** Main will contain this revert. Before Track 2 merges, it must revert this revert, or rebase and
re-apply #1011. Otherwise git treats #1011 as already merged and then undone.

**How to see it.** Bottom now-playing bar, the Home, player and Where it plays of preview.11, and Search from #1009.

**Tests.** Check; full `bun run test:integration` (this removes Core code).

---

## PR 1 — Let people choose Original again in Playback's audio and subtitle languages

**Problem.** In Settings → Playback, once you pick a language you can't go back to **Original**: ChoiceGroup ignores
the empty value.

**What changes.** Original has a value ChoiceGroup accepts again, so it saves and shows as checked. (From dc81be3d.)

**How to see it.** Settings → Playback → Audio language: pick Italiano, then Original. It stays checked after a reload.
Same for subtitles.

**Tests.** Check.

---

## PR 2 — Let long Couch and device names wrap in Settings instead of widening the phone

**Problem.** A long device or station name in Settings widens a phone's page, so it scrolls sideways.

**What changes.**
- Settings rows let their label wrap (SettingsRow, Devices, Radio).
- The Couch's name above each Settings page's heading wraps too, instead of truncating. Its unbreakable word was still
  widening the page. A one-line name keeps the same tap height.
- (From 7bd6e0f6, without its ScopeLine and Couch-name row changes, which belong to #1011's layout.)

**How to see it.** Name the Couch or a device with a 56-character word, then open Settings → Devices and Settings →
Playback at 390 px wide. The name wraps and the page stays 390 px (410–485 px before).

**Tests.** Check.

---

## PR 3 — Find a station by part of its name in a Radio search

**Problem.** Search's palette misses a station that Radio's own filter finds by part of its name: "Northw" doesn't
find Northwind.

**What changes.** A station's name may hold the typed words anywhere in a word, as Radio's filter does. (search.ts of
5ccbac2f.)

**How to see it.** Search, Radio chip, type `Northw` (or part of any built-in station's name): the station shows.

**Tests.** Check.

---

## PR 4 — Make the player's Full screen button follow the window, and leave full screen when leaving the player

**Problem.** In the app, the player's Full screen button uses the page's Fullscreen API. So it disagrees with the
system's green button, menu and shortcut, and leaving the player can leave the window stuck in full screen.

**What changes.**
- In the app, the button makes the window itself full screen (`couchApp.fullScreen`), and its icon follows the window
  however it got there.
- Leaving the player leaves a full screen it entered. It counts as the player's from the moment it asks, so leaving
  mid-entry still cleans up. A full screen chosen with the green button or menu stays.
- A browser tab keeps the Fullscreen API.

**Behaviour changes.**
- In the app, the player's full screen is the window's own on every platform (macOS, Windows, Linux), not the page's.
- An app from before this change that joins this Couch as **Another Couch** has no `couchApp.fullScreen`, so it falls
  back to the Fullscreen API as before.

**How to see it.** On a Mac:
- Full player → Full screen; then try the green button, View → Toggle Full Screen, Ctrl-Cmd-F and Escape. The icon
  always matches.
- Leaving the player leaves a full screen the player entered, but not one from the green button.

Also check a browser tab, and Windows/Linux if you can.

**Tests.** Check (no app tests exist). From 9f30d955 + ca9a371b.

---

## PR 5 — Show what Couch plays in the system's Now Playing and answer the media keys while synced sound or Live plays

**Problem.** Synced sound and Live play through Web Audio, which Chromium doesn't show in Now Playing (macOS Now
Playing, Windows media controls, Linux MPRIS). The media keys also stop working once they pause.

**What changes.**
- A silent, looping element at volume 0 holds the page's place in Now Playing and follows Play and Pause. It opens no
  audio stream, so the computer can still sleep.
- Now Playing gets a station's programme, a Twitch stream's channel and title, and an episode's series as album.
- Play, Pause and Stop that can't apply right now do nothing, instead of pausing the page behind Core's back.
- Outside the app, a phone or browser tab claims Now Playing only while it plays the sound. A phone that only shows the
  picture or controls leaves the person's own music alone.

**Behaviour change.** In the desktop app, a window that only controls the TV also takes Now Playing and the media
keys: the owner chose this for one person's computer.

**How to see it.**
- On a Mac, play a radio station and a YouTube video on synced sound across two devices. Control Centre shows
  title, artist and artwork; F7–F9 work; it stays after a minute paused.
- A window controlling only the TV shows it too.
- The Mac still sleeps: `pmset -g assertions` shows no audio assertion.
- A phone that plays only the picture doesn't take Now Playing.

**Tests.** Check. From the media-session parts of 2fc6c548, b747794c, ba002f78, 2e100a4d, 8f1c0a18 and 2ea207ac.

---

## PR 6 — Give the tray Couch's status, Pair a device, sharing and updates

**Problem.** The menu-bar or tray icon only opens and quits Couch. You can't see whether Couch is connected or
sharing, stop a share or pair a device without the window.

**What changes.** The tray menu shows:
- the Couch's name, its connection and Share on network
- **Pair a device…** (for admins), which opens Devices with a code
- **Settings…**
- while sharing, what's shared and **Stop sharing**, which works with the window hidden; the icon gets a dot
- Check for updates, its progress, and Restart to update

The story *Host on my computer* gets #1011's line back (approved by the owner):

> Closing the window leaves Couch playing for everyone; Couch's icon in the menu bar or tray opens it, pairs a device,
> stops sharing and updates, and **Quit Couch** stops it.

**Behaviour change.** When this app joins an older Couch as **Another Couch**, that Couch's pages don't answer the tray,
so **Settings…** and **Pair a device…** do nothing there.

**How to see it.** On a Mac and on Linux:
- The tray shows the name, connection and network.
- Pair a device… opens Devices with the code.
- Share the screen: the icon gets a dot, and Stop sharing works with the window hidden.
- Check for updates.

**Tests.** Check. From the tray parts of 2fc6c548 and ccf14502.

---

## PR 7 — Show a programme once on Home when it played from links with extras, such as a YouTube share's

**Problem.** The same video played from `watch?v=X&si=…` and from `watch?v=X` shows twice in Continue, and again in
Played recently or For later.

**What changes.**
- Home knows one programme across the links it played from. `providerMediaPage` drops only YouTube's harmless `si` and
  `t`. A link with any other extra or a fragment (`&token=`, `#…`) gets no public page, so private links never become
  public history URLs.
- Items Couch doesn't know as provider media are kept apart by their exact URL.
- (From af740910, c8d6dea8 and 65b6fad2; not f03ce1fa, which caused the "radio spawns into place" regression.)

**Known, left out.**
- Played recently can still list a finished programme twice when it was played from two links.
- Continue can still show another link of the programme that's playing.

**How to see it.** Play `youtube.com/watch?v=X&si=…` part-way, then the plain link. Continue shows it once, and Played
recently and For later don't repeat it.

**Tests.** Check; `test:integration history-provider-url`.

---

## PR 8 — Keep what plays on another device out of Continue

**Problem.** While the TV plays a film, the laptop's Home can offer that same film in Continue, or even lead with it.

**What changes.**
- Core tells each window the media of every Playback it may see; private ones stay blank.
- Home leaves those out of Continue before it picks what to lead with. (mediaId hunks of 195899b7 and a Home filter,
  by hand.)
- Same known gap as PR 7: another link of the playing programme can still show.

**How to see it.** Play a film on the TV from the phone. On the laptop, Home neither leads with it nor lists it in
Continue.

**Tests.** Check; `test:integration server-selection live-audience live-outputs`.

---

## PR 9 — Keep a video's place for Continue when it plays on after an error

**Problem.** When a browser refuses a source and Core relays it instead, the load reports an error, may load again,
and then plays on. Its progress stopped at the error, so Continue keeps the place from before the error.

**What changes.**
- Core remembers which Playback reported the error. When that same Playback plays again, with or without a `loading`
  report in between, it keeps its place from there on. (From c1952c27.)

**How to see it.** Play anything whose first direct load errors and is then relayed. Stop half-way: Continue has it at
the right place.

**Tests.** Check; `test:integration provider-resume`. Its new case fails on main: it saves 5 instead of 42.

---

## PR 10 — End the stopped sharing and removed listener notices with a full stop

**Problem.** Two notices end without a full stop.

**What changes.** They do now. (1ff07120.)

**Tests.** Check.

---

## PR 10b — Keep the Live listener test's sampling to its own ticks, so a slow run no longer takes extra samples

**Problem.** A `sendspin-route` unit test reads the real clock, so a slow run can take extra samples and fail.

**What changes.** Test only. (a92436fb.)

**Tests.** Check.

---

## PR 11 — Let the device that shares see who receives its share, privately too

**Problem.** When a phone plays a laptop's screen share privately, the laptop can't see that anyone receives it.

**What changes.**
- The sharing device's own private summary of its share counts and names its receivers.
- Other devices still see nothing of a private share. (2c00291b.)

**How to see it.** Share the laptop's screen and play it privately on a phone. The laptop's share line counts and names
the phone, and a third device sees nothing.

**Tests.** Check; `test:integration live-audience live-outputs`. The new tests fail on main.

---

## PR 12 — Link RaiPlay episodes found by search to their programme, and name RaiPlay's seasons and episodes without its season labels

**Problem.**
- A RaiPlay episode found by search has no link to its programme.
- Seasons read "Blob 9 - Puntate", and captions start with "St 2026/27 -".

**What changes.**
- Search episodes link to their programme.
- Seasons are named by the season alone.
- RaiPlay's season label is dropped from captions ("St 2026/27 -", "St 2025 Ep 1 -", "St 1 Ep 1 -"), including on
  RaiPlay items saved before.
- The "Puntate" set link is left out when the programme link says the same.
- (ba29f26b, the RaiPlay hunks of 2ceae64b, 2bd15faa, and the ContentSet filter of 2283bdf2.)

**How to see it.** Search "Blob" on RaiPlay and play an episode:
- Its menu has **Go to Blob**, not Go to Puntate.
- Seasons read "Blob 9".
- Captions have no "St …" prefix (also one-digit ones like "St 1 Ep 1 - Mare fuori").

**Tests.** Check (media-hierarchy).

---

## PR 13 — Let stations and live streams pause, and resume them at their live edge

**Problem.** Stations and live streams can't pause: Pause is disabled.

**What changes.**
- Everything with programme controls can pause.
- Resuming a paused live stream loads it again at its live edge ("now"), in the browser's player and in mpv.
- Play while it is already playing doesn't reload it.
- A picture that follows synced sound keeps that sound's clock.
- (eeef1389's transport, renderer and mpv parts, and f4f96758 without design.md.)

**Behaviour change.** Stations and live streams can now pause.

**How to see it.**
- A station and a Twitch live stream: Pause works, and Play resumes at now. Play while it plays doesn't restart it.
- Also try a station on synced sound across two devices, and an MPEG-2 Live TV channel in mpv on the host.

**Tests.** Check (renderer-hls, playback-status).

---

## PR 14 — Play on a receiver that shows someone's private share starts there without the sharer

**Problem.** The TV shows the laptop's private share. Choosing Play on the TV from the phone pulls the sharer into the
new item.

**What changes.**
- The new item plays on the TV alone, and the share stays held with its programme. (One line of 183e3c8b, plus its
  test.)

**How to see it.** The laptop shares its screen privately to the TV. From the phone, Play on the TV: the new item plays
on the TV alone.

**Tests.** Check; `test:integration live-outputs`. The new test fails on main.

---

## PR 15 — Offer a series' next episode on its page while it plays

**Problem.** While this window's Playback plays episode 3, here or on the TV, the series page's Play offers episode 3
again, or an earlier unfinished one.

**What changes.**
- While one of its episodes plays, the series page offers only the episode after it.
- After the last episode it offers nothing, so Play all and Play on no longer start the series again.
- Anime resume and season Play don't override this. (From 2283bdf2, reworked.)

**How to see it.**
- Play episode 3 here or on the TV, then open the series: Play offers episode 4.
- With the last episode playing, there's no Play.
- Also try an AnimeSaturn or AnimeUnity series.

**Tests.** Check (source-journeys).

---

## PR 16 — Read a picture through Couch when its host refuses the browser, so RaiPlay's show on phones

**Problem.** RaiPlay's image CDN refuses some phones, so its pictures show as typeset covers.

**What changes.**
- A picture that fails is read once through Core and shown from an object URL.
- Up to 64 are kept; the oldest unused ones are let go, never one an artwork still shows. A picture is held from its
  read until the artwork lets it go.
- The Stage and player measure the picture's real shape.
- (8b5c2ade and MediaArtwork's fallback, by hand on main.)

**How to see it.** In a phone-sized browser (and a real phone if you can), open RaiPlay's front page and a programme:
the pictures show.

**Tests.** Check.

---

## PR 17 — Show a video's picture on a device that joined a station with its Sound key

**Problem.** While a station plays, a screen's Picture key can't be pressed. So a TV that joins with **Sound** stays
sound-only, and a video played next doesn't show on it.

**What changes.** While what plays has no picture, a device that lends its screen joins with Sound and its picture, as
Play on starts one. (ef250f75.)

**How to see it.** A station plays on the phone. In Where it plays, turn on the TV's Sound, then play a video next: the
TV shows it.

**Tests.** Check (where-it-plays-rules).

---

## PR 18 — Make Enter in Search open the results, playing a suggestion only once it's chosen

**Problem.** Enter in Search plays the top suggestion as soon as one arrives, so typing a search and pressing Enter can
start something you didn't pick.

**What changes.**
- Enter on what you typed opens the results.
- A suggestion plays or opens only once the keys, the pointer or the TV's focus chose it.
- A pasted link still does its first verb (Play, Play all or Open).
- On its own results page, Enter moves the focus to the closest match, which plays only when pressed.
- Logic only: no change to the field's look or focus edge. (From efa95115.)

**Behaviour change.** Enter opens the results (owner approved).

**How to see it.**
- Type `nts` and press Enter at once: the results open and nothing plays.
- Arrow down to a suggestion and press Enter: it plays or opens.
- Paste a YouTube link and press Enter: it plays.

**Tests.** Check.

---

## PR 19 — Drop the Webpage or Direct media choice for every pasted link

**Problem.** A pasted link's page asked "Open as: Webpage / Direct media". Direct media on a YouTube, Spotify, Twitch or NTS link always ends in "Can't play", and a link to a media file needed the right choice to play. Mixcloud's pages that only open offered it too.

**What changes.**
- The choice is gone for every pasted link.
- A link to a media file on a site Couch doesn't know (`.mp4`, `.m3u8`, `.mp3`…) plays as itself; any other link goes through its page, as Webpage did.
- Quality stays for video.

**How to see it.** Paste a YouTube link and choose how to play it: there's no Open as row. Paste a Mixcloud user's playlists link: only Open page. Paste a link to an `.mp4` and press Play: it plays.

**Tests.** Check.

---

## PR 20 — Give a device that shared Live its own Play back once the share ends, instead of the speaker it shared to

**Problem.** A laptop that plays its Live audio on a speaker then controls that speaker. When the share ends, its Play
still goes to the speaker.

**What changes.**
- Once the share ends and leaves nothing queued on that speaker, the laptop's Play is its own again.
- If the laptop queued something ordinary there, it keeps controlling it.
- (The hub part of c0596adb, plus its test; 195899b7 stays in Track 2.)

**How to see it.** The laptop shares Live audio to a speaker, then ends the share: the laptop's Play plays on the
laptop.

**Tests.** Check; `test:integration live-audience live-input`. The new test fails on main.

---

## PR 21 — Offer Choose how to play only for a pasted link that plays, not for a page or a station's site

**Problem.** The palette offered "Choose how to play" for a pasted page that only opens (a Mixcloud user's playlists) and for a station's site. It led to a page with nothing to choose.

**What changes.** "Choose how to play" shows only for a link that plays, where its page can choose a quality and where it plays.

**How to see it.** Paste `https://www.mixcloud.com/worldwidefm/playlists/`: the palette offers only Open. Paste a YouTube link: Choose how to play is still there.

**Tests.** Check.

---

## PR 22 — Offer a video quality only for video, not for songs, mixes or radio episodes

**Problem.** A pasted Spotify song, LYL or NTS episode or Mixcloud mix offered Quality (Best, 1080p, 720p, 480p), though it has no picture.

**What changes.**
- Quality is offered only for video.
- Spotify, Mixcloud and the radio archives join Bandcamp and SoundCloud as sound-only sources, and audio files stay excluded.
- The player's own quality choice follows the same rule.

**How to see it.** Paste `https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC` and choose how to play it: no Quality row. A YouTube link keeps it.

**Tests.** Check.

---

## PR 23 — Offer Try again only for an error that can pass, not when the source can't play here

**Problem.** After "This item requires DRM playback" or "This live stream is offline", the player still offered Try again, which can only fail the same way.

**What changes.**
- When the source itself says it can't play here (DRM, region, sign-in, removed, offline stream), Core marks the error as lasting.
- The player then offers no Try again, and the transport's first slot stays in place, disabled.
- Other errors keep Try again. The next item clears the mark.

**How to see it.** Paste an offline Twitch channel (`https://www.twitch.tv/nts_radio` when it isn't streaming) and press Play. The player says it's offline, with no Try again.

**Tests.** Check; `test:integration provider-errors provider-resume playback-presentation rest-play-settlement`. provider-errors checks that a lasting error is marked, an ordinary one isn't, and the next item clears it.

---

## PR 24 — Lead Home with what can play, not with an item that failed

**Problem.** When the current item failed, Home led with its title and "Can't play", above everything that could play.

**What changes.** An item that failed no longer leads Home: Continue or a station on air leads instead. The now-playing bar still shows the failed item and why.

**How to see it.** Play something that fails (an offline Twitch channel), then open Home: it leads with Continue or a station, and the bar still says Can't play.

**Tests.** Check.

---

## PR 25 — Say a pasted Twitch channel is Offline and offer Open, not Play, while it doesn't stream

**Problem.** A pasted Twitch channel that isn't streaming offered Play and Choose how to play, which end in "This live stream is offline".

**What changes.**
- Couch reads whether the channel is live from its page.
- While it's offline, the palette offers Open, marked Offline, and its results page offers no Play.
- Its page lists past broadcasts and saves the channel.

**How to see it.** Paste `https://www.twitch.tv/nts_radio` while it's offline: the palette shows only "Open … Offline".

**Tests.** Check.

---

## PR 26 — Play a live Twitch channel's stream from its page's Play, not a Play all of the channel

**Problem.** A live Twitch channel's page offered Play all, which queues the live stream and every past broadcast as a list.

**What changes.**
- While the channel is live, its page's Play plays the live stream.
- Queue all and the list of past broadcasts stay as they were.

**How to see it.** Open a live channel's page (from Search, or by pasting `https://www.twitch.tv/<a live channel>` and choosing Open). It offers Play, and Play starts the stream.

**Tests.** Check.

---

## PR 27 — Lead a pasted live Twitch channel with Play, so Enter plays it

**Problem.** Pasting a live Twitch channel selected Open, so Enter went to its page instead of playing the stream.

**What changes.** Once Couch knows the channel is live, the palette leads with "Play <channel>" and selects it, so Enter plays the stream. Open follows. An offline channel still leads with Open.

**How to see it.** Paste `https://www.twitch.tv/<a live channel>`: Play is first and selected. Enter plays the stream.

**Tests.** Check.

---

## PR 28 — Name a pasted YouTube, RaiPlay or Twitch link by its title, as episodes, mixes and songs already are

**Problem.** A pasted YouTube or RaiPlay video, or a Twitch channel, showed its address ("Play www.youtube.com/watch?v=…") where a pasted Mixcloud mix, LYL episode or Spotify song shows its title.

**What changes.** The palette names these links by their page's title once Couch has read it.

**How to see it.** Paste `https://www.youtube.com/watch?v=aqz-KE-bpKQ`: Play reads "Big Buck Bunny 60fps 4K - Official Blender Foundation Short Film".

**Tests.** Check.

---

## PR 29 — Lead an artist search with the artist, not a radio archive's episode named after them

**Problem.** Searching an artist ("nils frahm", "four tet") led with an old radio episode titled with the artist's name. The radio archives answer last, so it replaced the artist about 3 seconds in.

**What changes.** A radio archive's episode named like the search no longer outranks the artist's own page on title alone. It still leads when nothing else matches as well.

**How to see it.** Search "nils frahm" and wait: "Nils Frahm · artist · Spotify" leads and stays.

**Tests.** Check. search-results.test.ts checks the ranking: it fails on the old rule.

---

## For the release note

- **Behaviour changes:**
  - stations and live streams can pause (PR 13)
  - in the app, a window that only controls the TV takes Now Playing and the media keys (PR 5)
  - Enter in Search opens the results (PR 18)
  - full screen in the app is the window's own (PR 4)
- **Known issues:**
  - Play can go to the TV after visiting Remote or while looking at another Playback (Track 2)
  - Played recently can list a programme twice (PR 7)
  - `tv-diagnose`'s path redaction test fails on Linux hosts, already on main
