# Providers

Kit Sources reads public catalogues and player data. Couch selects the source,
owns the network boundary, chooses the streams each Device can play and keeps
saved links stable across provider moves. Only canonical public page URLs go
into Saved. Player URLs and credentials stay in Core.

Core runs Kit's sources on one Effect runtime (`src/server/runtime.ts`) over
its DNS-pinned fetch. Each source keeps one session (client IDs, tokens,
mirrors) for Core's lifetime; responses are cached only where Couch asks.
Catalogue and player reads have bounded bodies and timeouts. A 25-second player
budget covers sequential title, embed and playlist reads within the 30-second
playback deadline. Anonymous sessions such as AnimeUnity's paging cookie stay
with their origin. No site-provided JavaScript runs in Core.

Any other link goes to Kit's Web source (`@avoid.quest/sources/web`) through
the same public network runtime. A link to an audio or video file, an HLS
playlist or an M3U list plays as it is. A page plays its own player: the stream
Kit ranks first from its media tags, JSON-LD or player data, or, with no
stream, its one embedded YouTube player, which plays through Couch's YouTube
path. Any other link fails with "This website isn't supported." A page that doesn't
answer (no connection, the 6-second deadline, a 5xx or a 429) fails with the
retryable "The website did not respond. Try again shortly." instead. Couch runs
no site-specific extractor of its own.

## Public network boundary

Web extraction and the media it resolves reach only public internet addresses
(`src/server/public-network.ts`). A provider's playlist can't point Core at
loopback, LAN or reserved addresses; explicitly configured direct, IPTV and
radio sources keep LAN access.

- Every DNS answer must be public, and the socket connects to those checked
  addresses; redirects repeat the check, keeping Host and SNI.
- FFmpeg goes through an authenticated temporary loopback proxy that applies the
  same check, so its own manifest fetches are constrained too.
- Core reads every playlist and rewrites its nested playlists through its
  signed relay. A file or segment goes to the Device at the provider's own
  HTTPS address when Core's pinned request, sent with the Device's Origin and
  User-Agent and no provider credentials, says the Device may read it. One probe
  of the first segment decides a route's segments, and only segments on that
  segment's origin go direct (`src/server/pass-through.ts`).
  Everything else goes through the relay, and a Device that fails on a direct
  address reloads once through it. Core's own decoder and mpv read only the
  relay; with the compressor on, segments are relayed and a file goes direct
  only when it allows CORS. Credentials stay bound to the source's exact
  origin; cross-origin children get only provider context (User-Agent, Referer
  reduced to its origin, Origin).
- YouTube uses Kit's optional `youtube-direct` adapter with a caller-owned
  Innertube client. Core checks selected files with a one-byte range request.
  When a URL is refused it tries the HLS master or one alternate file. WebKit
  can use a matched HLS picture and original soundtrack.
- Bandcamp uses the public MP3 stream. Unavailable album tracks retain their
  positions in Kit's catalogue and stay out of Couch's playback queue.
- `couch.log` records `media resolve`, `media resolved` and `media response`
  lines per attempt, with hosts and fingerprints but no signed URLs, cookies or
  IPs. What Couch resolves in an item's last seconds, to follow it sooner, has
  `ahead` for its ID. To report a failure, send those lines for one failure and
  one Try again.

## Chapters

Kit gives an item's chapters with its media where they cost no request (a
Mixcloud show's track list), and apart from it otherwise (YouTube's, a Twitch
recording's games): Core asks for those once the item loads. They stay with the item through another quality
or a renewed link. An item plays without them when that fails.

## Previews

Scene previews are optional and never block playback. Core reads Kit's
YouTube and Twitch storyboards, a declared timed-image manifest
(StreamingCommunity and AnimeUnity's `window.thumbnailsUrl`, RaiPlay's
`vtt_poster_thumbs_url`) or an HLS `EXT-X-IMAGE-STREAM-INF` track on finite VOD.
Nothing is guessed or extracted from frames. `/api/playback-preview` checks
pairing, playback and output consent; Core alone keeps manifest and image URLs.
Image acceptance uses the bytes' signature and dimensions, not the URL or
Content-Type (Twitch and YouTube mislabel theirs).

## 123MoviesFree

Catalogue at `https://ww8.123moviesfree.net`: films `/movie/<slug>-<id>/`, TV
seasons `/season/<slug>-<id>/`; Couch marks the selected episode as `?episode=N`.

- Player metadata (`https://ployan.me/watch/`, `/get/<token>`): the token is
  salt-IV-ciphertext in hex, AES-GCM with a PBKDF2-SHA256 key from the public
  string `player` (1,000 iterations), over `id+episode+server+timestamp`.
- Server 1 answers `mode: "direct"` with `/hls/<info>/master.m3u8`; for some
  titles that manifest returns HTTP 502 from the provider. Couch then tries
  Server 2 once: its `embed` answer maps through Emboser to VidNest Beta
  (`new.vidnest.fun/flixhq/...`, nonce-checked AES-GCM). Only that path is
  implemented; other embed players were unreliable or need script execution.
- Subtitles: `/sub/<token>/index.json`, WebVTT only, at most 16 tracks.

## AnimeSaturn

`https://animesaturn.ro/`: catalogue `/anime/`, titles `/anime/<slug>/`, episodes
at their own root page. Episode lists load in chunks of 50 via
`POST /wp-admin/admin-ajax.php` (`action=miruro_load_eplchunk`, with the nonce and
series ID from the title page). Players publish their source as a literal
(`var src`, `var primary`); Kit tries HD (Streampeaker HLS or progressive MP4,
probed with a one-byte range) before Mega.

## AnimeUnity

Kit reads the site from its own mirror list; saved IDs stay canonical to `.so`,
and the transport maps them. Titles are `/anime/{id}-{slug}`, episodes add
a database ID (not the episode number).

- Search: `/archivio?title=` (`records` on `<archivio>`); more pages:
  `POST /archivio/get-animes` with the page's CSRF token and session cookies.
- Episodes come in ranges of 120 (`/info_api/{id}/{n}?start_range=&end_range=`).
- The player embeds `vixcloud.<tld>`; Kit reads `window.masterPlaylist` and
  builds the HLS URL as the site's script does (adding `h=1` for FHD).
- On a failure, Kit tries its next mirror, and Couch follows a catalogue
  redirect to another AnimeUnity domain that keeps the same path.

## Mixcloud

`api.mixcloud.com`, Mixcloud's public REST API: search (`/search/?type=cloudcast`),
a user's uploads (`/<user>/cloudcasts/`) with their playlists first, a user's
favorites, listens and playlists and one playlist's mixes, 24 per page by `offset`. The API never gives
audio. Kit resolves a mix from its public page, the URL Couch keeps. Play all and Autoplay take a user's or playlist's first 500
mixes, its pages sharing one 30-second deadline; a user's page says how many uploads
they have. A user's playlists page is opened to choose a playlist. Mixcloud throttles with HTTP 403 and `Retry-After` (seconds, also in
`error.retry_after`); Core sends nothing to Mixcloud until that time has passed
and says how long to wait.

## Radio archives

Past episodes of the stations in avoid radio, each read by Kit's `Radio` from the
station's own public API:

| Station | Search | Lists | Episode recording |
| --- | --- | --- | --- |
| Lyl Radio | `strapi.lyl.live/api/lyl/search?q=` | GraphQL `episodesByShow`; a residents page by style (`/shows/residents?styles=`) is `showsByStyles`, then every show's episodes | `audio.url`, else SoundCloud, else Mixcloud |
| NTS | `/api/v2/search` | `/api/v2/shows/<show>/episodes`, 12 per page | `audio_sources` (SoundCloud or Mixcloud) |
| Cashmere Radio | WordPress `episode?search=` and show pages | `episode?categories=` (the show's category) | `episode_mixcloud_link` |
| Sygma Radio | the catalogue embedded in its home page, kept an hour | `backend.radio.syg.ma/shows/<show>.json` | `mc_link` |
| HKCR | `cms.hkcr.live/shows/search` | `/shows?residents=` | `mixFile.url`, else the Mixcloud player's `feed`, else YouTube |
| Internet Public Radio | `/api/search` | Sanity GROQ by resident or series | `audioUrl` (SoundCloud or Mixcloud) |
| Radio BlackOut | WordPress `podcast?search=` (titles) | `podcast?podcastfilter=` (the show's filter) | the post's `<audio>`/`<source>`, else a SoundCloud or Mixcloud player |
| Resonance Extra | series names from `/api/series_index`, kept a day | `/api/series/<series>` | `mixcloud_stream_url`, or the original broadcast's for a repeat |
| Radio Alhara | its Mixcloud uploads, kept a day | — (Mixcloud items) | Mixcloud |

- Links classify without fetching, by Kit's own rules (`archiveLink` in
  `src/shared/archives.ts`, `mixcloudLink` in `src/shared/mixcloud.ts`): an
  episode page is an atom; a show, resident, series, style, contributor or
  guests page is a playlist, newest first, each episode once, at most 500. A
  station's page of all its shows (`cashmereradio.com/shows/`) is opened to
  choose from; HKCR takes 13 seconds to send its 500 residents. Episodes not
  yet aired are left out.
- Every request goes through the public network boundary, and a list's pages share
  one 30-second deadline. Pictures are shown only from each station's own image
  hosts. WordPress stations (Cashmere, Radio BlackOut) stop at the last page
  `X-WP-TotalPages` counts.
- A search asks every station at once; each has 4 seconds. The show of the
  searched name comes first, then its newest episodes. A station that fails
  or is slow is named ("NTS didn't answer.") and the others still show.
- Playback resolves the station's episode page to a direct file or a Kit
  provider. Up next, Saved and history keep the original episode page.
  Autoplay continues through the episode's show.

## Bandcamp artists and labels

An artist's or a label's site (`<artist>.bandcamp.com`) opens with all its
releases, read from its `/music` page: the first 16 are in the HTML, the others in
the grid's `data-client-items`.

## Bandcamp fan pages

A fan's collection (`bandcamp.com/<fan>`) and wishlist (`/<fan>/wishlist`) read
the page's `pagedata` literal (fan ID, first items, paging token), then page with
the site's own `POST /api/fancollection/1/{collection,wishlist}_items`. Kit uses
the public Bandcamp storefront with an explicit user agent and no redirects.
**Play all** and **Queue all** read 100 releases per request, keeping up to
500 tracks plus four spare releases to replace failures. Core reads up to four
albums concurrently and preserves track order. Play all starts on the
first page's first four albums and adds the rest to the same Autoplay once read;
what was read when the time runs out is what plays. When that is under 500 tracks
and the fan has more, the Device that pressed Play all says how many play.

## SoundCloud lists

Kit reads sets and profiles, including reposts, using SoundCloud's public API.
A profile's likes, reposts, tracks and popular tracks play whole, by their own
links; its sets and albums are opened to choose from.
For sets it loads missing track details only for the requested slice in batches
of up to 50. Profiles retain the upstream cursor, including across sparse pages.

## Spotify

Spotify plays only in its own DRM player. Couch reads the literal track list from
the public embed page (`open.spotify.com/embed/{track,album,playlist,artist}/<id>`,
`__NEXT_DATA__`), with no account. An artist link plays the top tracks in the
order Spotify lists them in the embed (up to ten). Each track keeps its canonical
`open.spotify.com/track/<id>` link in Up next and Saved, and its meta line says it
plays from YouTube: at play time Couch searches YouTube for "artists title" and
plays the video closest to Spotify's length, within 10 seconds, whose title has
every word of the track's title (its "(feat. …)", "[…]" and " - Remastered …" parts
aside) and whose title or channel names one of its artists ("<Artist> - Topic"
does). With none, the item is unavailable with **Try again**.

Kit handles the anonymous Spotify session, search and embed parsing. Couch
keeps structured artist credits for matching, including names with commas.
Search failures affect Spotify alone.

## Queue limit

Up next holds 500 entries. A pasted or opened list (a YouTube playlist, a Bandcamp
album, a SoundCloud set or profile, a Spotify list) longer than that plays its first
500, or queues as many as Up next has room for, and says so. Whole-series queueing stops at 500 episodes; longer series
return an error, and their episodes stay playable one by one.
