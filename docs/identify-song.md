# Identify a song

In the player, **Identify song** takes a short excerpt of what plays and looks it
up: a station, a radio show, a mix, a film, a series, Live TV, a stream. Only a
track that already says which song it is has no button (`namesItsSong` in Kit).
Recognition runs only when someone presses the button. A match links to Couch
Search (YouTube, Bandcamp, SoundCloud) with its artist and title. Completed
lookups, no-matches included, are saved under **Saved → Identified songs** with
what played, its show or programme, and who asked. A song from a recording can be
played again from where it was heard, while the recording is in Played.

## How it works

- `POST /api/identified-songs` takes `{ "playbackId" }`; `GET` lists what was
  found. It requires programme permission, which Core rechecks throughout.
- Core reads what plays a second time, through its own relay and public-media
  proxy, on the sound track that plays. The relay knows a source's headers and
  renews its links. A recording is heard from 8 s before the second it is at,
  because people ask about what they just heard; an endless source through a link
  of its own from its live edge, which can be ahead of what a listener hears.
- FFmpeg decodes up to 12 s to mono 16 kHz PCM, and Core fingerprints it in
  memory. It sends Shazam the fingerprint, its duration and a timestamp, no
  audio, address or Couch identity; Shazam still sees Core's IP address. One
  identification runs at a time per Couch, with a 45 s deadline (20 s for the
  service).
- Couch can't listen to a private-network address, to a protected (DRM) source,
  or to a screen or sound that another device shares directly. It says so.
- The fingerprint and the request are Kit's (`@avoid.quest/media/recognize`), after
  MIT-licensed projects ([vendor/shazam-signature](../vendor/shazam-signature/README.md)).
- Shazam's protocol is **unofficial**: it may change, fail or limit requests.
  There are no automatic retries.

`tests/identify-song.integration.ts` uses a stream fixture, real FFmpeg
(`COUCH_TEST_FFMPEG`) and injected recognition responses; nothing depends on a
live Shazam reply.
