# Live audio over Sendspin

[Live audio](../GLOSSARY.md) and relaxed scheduled sound use the unmodified
official SDKs: `@sendspin/sendspin-js` in browsers and
`@sonn-audio/node-sendspin` in Core. Couch supplies capture, encoding,
presentation timestamps, group membership and authorization; the SDKs own the
connection, Noise encryption, clock sync, decoding and reconnection. On
computers all sound, Live and relaxed, plays with Couch's own player
(`live-player.ts`) on the SDK's `SendspinCore`; phones and pages that can't run
an AudioWorklet play it with the SDK's `SendspinPlayer`, which then starts each
Live chunk as it arrives (Timing explains both). Don't reach into SDK internals,
intercept its transport or parse its logs. What people do with it is in
[The gig in your ears](stories/the-gig-in-your-ears.md).

## Connection and identity

- Browsers connect with Noise (`client/init`); Core also accepts the Node SDK's
  plaintext `client/hello` behind the same token check. Couch selects
  `suite: "aesgcm"` because Electron's BoringSSL has no ChaCha20-Poly1305.
- A browser's Device ID is the SDK client ID (`loadSendspinClientIdentity`); the
  control connection and `SendspinPlayer` share it. Core keeps its own identity
  in the `sendspin_identity` table.
- `POST /api/audio/session` sets an HttpOnly, SameSite Strict cookie for
  `/sendspin`, so the SDK's URL carries no token. Non-browser clients can use
  `/api/audio/<token>/sendspin`. The upgrade binds the Device to
  `client/init.client_id` and must identify within ten seconds; revocation closes
  the transport even mid-handshake.
- While a Device plays Live, Core marks this connection's packets as voice (DSCP
  CS6), so Wi-Fi sends them ahead of other traffic. The mark goes on the TCP
  socket: Node accepts one on the TLS socket over it, but the packets leave
  without it.

## Pipeline

| Step | Why Couch owns it |
|---|---|
| Acquisition: timestamped f32 PCM | The browser SDK has no capture API. Main owns Live capture of inputs: the Mac native helper for **Native** inputs, a hidden capture page otherwise. Live **System audio** is the window's own timestamped capture, as relaxed System audio's. |
| Upload: validated `CaptureAudioPacket` per source epoch | The Node SDK has no public source start/end to declare a format. Publication tokens and epochs retire stale work. Core authorizes a **Native** input's upload, then redirects it to the audio worker's own loopback address with a ticket for one connection, so its sound never waits for Core's event loop. A browser's WebSocket can't follow a redirect: the capture page's upload passes through Core. |
| Encoding: 48 kHz stereo PCM16 and Opus | A Live capture at 48 kHz is already at the wire's rate: the worker sends each block's PCM whole as it arrives (a native input's blocks are 128 frames, 2.7 ms, or the buffer size chosen, up to 1024; an upload's can have 4,096). Cut up, a block's tail could be stamped past the next block, and the SDK's player plays by stamp. When the worker falls behind, the blocks waiting for it share chunks of up to 10 ms, so many listeners can't hold the capture up. Mono plays at full level on both sides. One FFmpeg per source does the rest: 64-tap `aresample`, PCM in 5 ms chunks at other rates, and Opus at a constant 320 kbps in 5 ms frames, so a frame's fill adds little to every listener's delay. Opus goes in MPEG-TS so each frame leaves as it's encoded (Ogg holds a page until the next, and the TS muxer holds packets under 170 bytes). |
| Capture-time mapping | The Node SDK timestamps at send time; Couch maps encoded offsets (with Opus pre-skip) back to measured capture blocks. |
| Group scheduling | Public `getPlayerTiming`, `sendStreamStart`, `sendPcmAudioFrame`, metadata and volume APIs. |

Core's audio worker (`build/audio-worker.mjs`) runs encoding and sessions off
Core's main thread. An upload that's rejected or silent for five seconds fails
only its source. When Core itself stands still for less than that, a share goes
on without the sound that got over two seconds old or that the native reader or
the sharing page had no room for. A page that still loses sound four seconds
later ends its share: its connection is too slow for that input. On a busy
computer the encoder can fall behind: Core then drops the waiting sound that not
even the latest listener could still play, and what follows is in time again. If
sound keeps getting too old though the encoder works, everything that waits is
dropped, or all of it would come just too late. PCM at 48 kHz doesn't need the
encoder and goes on. An encoder that gives nothing back for five seconds ends
the share, as one that crashed does.

## Metadata

Each publication has `startedAt` and optional `metadata: { title, description }`,
editable only by the capturing connection. Core sends them with the SDK's
`sendMetadata()`: title → `title`, the line → `artist`, elapsed time as
`progress`. The client shows elapsed time on Core's clock, so a device with a
wrong clock still shows the right time.

## Timing

- A group starts a song or film as far ahead as its speakers declared they need,
  once two seconds of it are decoded. A station, a file that comes no faster than
  it plays, and a relaxed share are heard a second after Core has the first of
  them, so a busy moment of the source makes no gap. Live has no shared delay:
  every chunk is stamped at its capture time, and each listener plays it at its
  own need (below). Settings saved with the old **Playback buffer floor** still
  load; the floor is ignored.
- Which player a page uses, for all its sound (`sendspin.ts` `sdkPlays`):

  | Device | Player | Why |
  |---|---|---|
  | Desktop browsers (Chrome, Edge, Firefox, Safari) | Couch's `LivePlayer` | It plays the chunks as one sound and follows its clock by changing speed. The SDK's player starts each chunk as its own buffer, which leaves more to go wrong where two meet (below). For Live there's no 15 ms batch either: on the rig's Linux listener it plays at 112–117 ms after capture, where the SDK's player played at 131–157 ms. |
  | Android | The SDK's `SendspinPlayer` | Chrome on Android plays a context that has an AudioWorklet through a FIFO filled from the worklet's thread (desktop Chrome bypasses it). Each time the FIFO runs dry the output plays a callback of silence and keeps that much more queued from then on, but `getOutputTimestamp()` still counts those silent frames as the context's (Chromium's `audio_destination.cc`, `push_pull_fifo.cc`). On the rig's phone `LivePlayer` ran up 56–60 ms of underruns (`AudioContext.playbackStats.underrunDuration`) in its first minute, its declared lead rose from about 39 to 99 ms, and it ended placed at 185 ms. The SDK's player has no worklet: on the same phone it ran up no such delay and played within about 1 ms of its placement. |
  | iOS | The SDK's `SendspinPlayer` | iOS plays a context's sound through a media element (so the silent switch doesn't mute it), fed by a `MediaStreamDestination` whose delay the context doesn't report. The SDK's player adds its own allowance for it (`IOS_UNREPORTED_OUTPUT_LATENCY_MS`, 55 ms) to where it plays and to `syncInfo.outputLatencyMs`; `LivePlayer` would play that much before its placement. |
  | Any page on Couch's plain HTTP address | The SDK's `SendspinPlayer` | Browsers offer AudioWorklet only to secure pages: Couch's `https://` address, or this computer's own. |

- `LivePlayer` runs the SDK's `SendspinCore` in its own Worker
  (`live-feed.ts`), which hands each decoded chunk straight to an AudioWorklet
  (`live-worklet.ts`) through a ring of shared memory (`live-ring.ts`). A
  message per chunk leaves garbage on the audio thread, and Chrome takes longer
  to collect it than a 128-frame callback has: a gap. Only cross-origin isolated
  pages may share memory (`server/frontend.ts`), so in Safari chunks go through a
  `MessagePort`, as the worklet's reports always do. The worklet uses the timeline
  from `@avoid.quest/media/sync`. Each chunk is due at its stamp on the synced
  clock, less the Sync delay, mapped to the frame heard then. The Worker keeps
  every chunk until its time has passed, and hands it over once it's due within
  four seconds: Core sends relaxed sound up to 30 s ahead and never again, so
  what came before the page may play, or while its context stood still, plays
  once it runs. After a new Sync delay, or once the output's clock moves 30 ms at
  once (another output), the worklet gets all of it again at its new time. Live is
  stamped for its listener's Sync delay and need, so Core moves that. No chunk
  waits for the page's main thread, where renders and other work hold every
  message behind them for tens of ms. The page keeps the AudioContext, its
  output readings and volume, and sends the Worker where the context's clock
  stands, with its own `performance.now()` so the Worker's clock lines up with
  it. It answers each of the Worker's reports, ten a second, as its own timers
  come once a second in a hidden tab until it plays. Chromium's
  `getOutputTimestamp()` gives the frame being heard and when; Firefox and
  Safari give the frame being rendered, so their reported `baseLatency` and
  `outputLatency` stand in.
  On a Linux computer Couch adds half the context's buffer to what Chromium tells.
  PipeWire's Pulse server counts a whole step of sound as played when it takes it
  (`do_process_done()` in its `pulse-server.c`), half a step too early on average, and
  its step is that buffer, unless another app asks for a shorter one. With 1,024 frames
  that's 11 ms, by which a group's Linux computer would be heard behind the others.
  A PulseAudio server counts what it still holds when it's asked
  (`protocol-native.c`), so there the sound should come half a buffer early; not measured.
  Firefox before 164 on Linux and Mac can freeze when asked
  ([bug 2087988](https://bugzilla.mozilla.org/show_bug.cgi?id=2087988)), so there
  Couch counts on the SDK's 40 ms, for relaxed sound too.
  The need below comes from the same reading, so placement and declaration agree.
- An output's latency stays one number, but Chromium's report of it wanders, most
  in its first ten seconds. So the player reads it over half a second and keeps
  that. In a group it's later corrected to the median of thirty seconds once that's
  3 ms away. Each time the context runs again it begins afresh, as the output may
  be another: it plays once it has read for 60 ms, by the median of what it has
  until the half second is read. An output that changes while it plays (Bluetooth)
  shows as five seconds more than 50 ms off, and it begins there by what it just
  read.
- Live keeps the first number for the whole listen, on any output. A sample is placed
  that much sooner, and the listener's need has the same number in it, so it cancels
  out: when Live is heard depends on the output alone. Another number would move the
  sound before Core has moved its place, and lose it: up to 2.6 s with Bluetooth.
- The worklet plays samples one after another from a short queue. The first
  chunk, and the first after the queue ran dry, starts exactly at its frame;
  what already passed is skipped, so lateness never shifts the timeline. While
  it plays, it follows the frames it was given by playing 0.3 % faster or slower
  once it's more than 1 ms off (the SDK's soft rate and deadband), never by a
  jump; beyond 200 ms (the SDK's resync threshold) the clock itself moved, and
  it starts again at the frame. Where its sound starts, stops or jumps (a pause, a
  seek, an empty queue), what was heard last fades into what follows over 5 ms, so
  nothing clicks. Core fades the sound it cuts itself when it starts an item
  anywhere but at its beginning. Volume is the SDK player's.
- In a group a page also declares what it needs from a packet to its sound, as both
  `requiredLeadTimeMs` and `minBufferMs` (`sendspin.ts` `declareRoomNeed`): its
  output, plus the lateness of its packets, decoded, that recurred in its last
  minute. For the SDK's player the output also counts what its render clock runs
  ahead of the clock it places by, and its 15 ms batch (`room-arrivals.ts`). The
  next player starts with that, or with the second Core sends ahead where it's
  less, and measures anew. A page that never measured leaves the SDK's 250 ms.
- The SDK's player follows its clock by speed only, in Live and in a group
  (`correctionThresholds`): by itself it would add or drop a sample in a chunk, a
  click each time. A chunk at another speed ends between two frames, and where
  the next one starts there, a frame plays in part or twice. So Couch has every
  chunk play whole frames, right after the last one's, at the speed that fits it in
  (`fillWholeFrames`).
- Each Receiver declares only its own need through the SDK's `minBufferMs`, read
  only once its sound is unlocked (a suspended context reports its base latency
  only):
  - `LivePlayer`: how far the context's render clock runs ahead of what's heard,
    as the player takes it: how far ahead of its time a sample has to reach the
    worklet (the output's latency and its render callback). It's read once the
    output was read for half a second.
  - `SendspinPlayer`: the latency its context reports, smoothed as the player does to
    place its chunks (`live-loss.ts` `liveOutputMs`: Chrome's report hops by 8 ms on an
    output that stays the same), a render callback and 128 frames (`liveJumpMs`). The player drops a chunk whose start the render clock has
    passed, and that clock moves a callback at a time, in whole blocks of 128
    frames. The callback is `baseLatency`, or where that's a block at most (WebKit,
    Firefox) the longest jump two chunks running saw the clock make. The player's own batch would hold a chunk for 15 ms
    (`scheduler.js` `scheduleQueueProcessing`), so Couch has it start each Live
    chunk as it arrives (`processAudioQueue`), and keep none while its context
    doesn't run (a phone waiting for its tap). When the context
    stops, Couch resets the player's estimate of the output's clock, which would
    run up to 100 ms ahead of it (`clock-source.js`).

  Plus how late its chunks arrive (below).
  Where the browser reports no output position, the first reading waits for one
  that includes an output latency (or the same twice, on a browser that reports
  none). Later the need follows both within a chunk once they're more than the 7 ms
  away that every listener has to spare.
- Before its first sound a listener measures its network. It declares 0, and
  Core sends it every chunk stamped a second past its capture (far past any
  need; it only decides which chunks Core sends). It plays none of them: each
  decoded chunk is measured and dropped (`LiveFeed.play`, or `live-loss.ts`
  in front of the SDK's `AudioScheduler`). A chunk arrived as late as Core's
  `send_ahead` less its stamp's distance on the synced clock once decoded: the
  network, the page and decoding, plus any clock error, which its playback has
  too. It doesn't depend on the stamp, and Core's input side isn't in it. After
  five tenths of a second it adds what recurred and its spare: the latest arrival that
  two of those tenths reached with a tenth between them, so one stall doesn't set
  it. A phone's Wi-Fi wakes up at the press and holds what comes meanwhile, so while the first two of the last five tenths are later than the rest
  it measures on, for a second and a half at most. When the context stops meanwhile, it
  begins again. Once it declares, Core places it and clears its stream (Sendspin
  `stream/clear`), and the player plays from there, with its whole need at once.
- Every listener has 7 ms for what comes late, on its way to Core or from there: for
  the ear they're the same. On a cable single chunks come late too: with less they're
  heard, and more saves hardly any.
  Of what comes back later than that it has twice as much to spare, 12 ms at most.
- From then on the same rule goes by the seconds of its last minute
  (`followArrivals`): what two of them reached that lie five seconds apart or more.
  So a phone's roam scan, stalls of 60 to 110 ms every 0.3 s for 3 s, moves nobody: the
  rise would come after it, for a minute and for nothing. One that lasts longer moves
  the listener in its sixth second. Its need rises at once and falls once it's more
  than 5 ms lower, so a stall that comes every 20 s stays covered, and one that stops
  coming is forgotten within a minute. Lateness of more than 130 ms over that minute's
  median isn't waited for, as after a connection that broke off for seconds.
- An output that needs its sound sooner than it tells would lose chunks that came in
  time all through the listen. So eight seconds running that each lost some add 10 ms
  to the need for the rest of the listen, 130 at most (`followLoss`): by then the rule
  above has answered what the network does. Not as much as the player missed by: it
  takes a new place slowly, and what it still misses by meanwhile would add up.
- A need that falls has a price: on air that stalls for 30 to 90 ms every 10 to 20 s,
  a phone loses more sound over an hour than with one that never does. That one plays
  later and later: who covers all of it plays late.
- The SDK's player changes over to the output's own clock within its first second
  and would then place all its sound again, a gap. For Live, Couch leaves that
  out: the player makes up the few ms between the two by speed.
- `LivePlayer`'s worklet counts lost chunks: a chunk is lost when it arrives
  after its first sample was due, either its frame passed or the sound before
  it ran out and its stamp follows on from that sound's (Core sent nothing in
  between). A chunk the shared ring has no room for until its time, as
  the worklet stopped reading it, is lost too.
- The SDK's player drops a late chunk silently, so with it Couch
  counts them chunk by chunk (`live-loss.ts`), wrapping the SDK's exported `AudioScheduler`
  and Web Audio's `createBuffer`, `getChannelData` and `start`. A chunk is lost
  when its start, the stamp less the output latency and Sync delay, passed more
  than 100 ms ago and the player never started it, or when it starts after a
  silence though its stamp follows on from the chunk before. Chunks the player
  discards in a guarded cutover (its private `performGuardedCutover`, which starts nothing for 0.3 s after a sync
  recorrection or a Sync delay or clock change) never count.
- With either player, chunks Core never sent, chunks a stream clear discarded,
  chunks it measured before its first sound, and anything in a second when the context wasn't running throughout or the clock
  isn't synced don't count. A Device that lost chunks in three of its last five seconds says that it's behind.
- Both players take a new place by speed: 0.3 % slower or faster, 3 ms a second, by
  playback rate, so no sample is cut or repeated. Core places a listener whose need
  fell 2 ms sooner each second (`live-lead.ts`), which either player follows. A need
  that rises places it at once. That comes after sound was lost to a second stall,
  unless it's a rise of under about 11 ms, which is glided to. The SDK's player
  glides only while it's less than 30 ms off: past that for 0.4 s it places its
  sound again at once (`recorrection-monitor.js`), a gap as long as the rise.
- Each listen measures anew: nothing is remembered across listens.
- Core measures its own input-side time per run and wire (Opus and PCM frames
  fill at their own pace): capture to the chunk reaching Core from the encoder,
  the highest of each half second. The first doesn't count: it holds what was
  captured while the encoder started. The next one with chunks in three of its
  tenths sets it, by what recurred in them as a listener does, so one stall while
  Core starts keeps nobody later; a source that always sends in fewer is measured from
  the third on, by the lowest of three. After ten seconds it follows what nine in ten of the
  last minute's readings stay under. On a Mac a chunk is 4 to 10 ms late once or twice a
  minute, as the system wakes a thread late: nobody waits for that. On a Linux host it's
  a dozen a minute, which counts. So does what recurs beyond the 7 ms every listener
  has, as an upload over Wi-Fi does.
- Each listener plays at its declaration, Sync delay and its wire's input-side
  time, to the millisecond: the same chunks, stamped later for it. Listeners don't
  wait for each other. It hears
  nothing until the input-side time and its own need are known, so it moves
  once; meanwhile Couch's own listener gets its chunks to measure, and the
  Playback waits for audio until one listener plays. Core forgets
  it when it leaves, when its session ends or is replaced, or when the input
  restarts. When
  the capture restarts, the last input-side time stands in until the new
  encoder's is measured, so listeners keep their places. A player that reports
  its state without declaring a buffer (another Sendspin player) needs at least
  the input-side time.
  Core keeps each chunk until the latest listener has played it.
- Sync is only as good as the browser's output-latency report; Couch can't
  correct a misreported output delay.
- Couch's log gets one line each time a wire's input side changes
  (`live input side opus: 26 ms`) and one when a listener's need
  changed (`live listener "Name" opus: declares 55 ms, input side 26 ms, plays
  81 ms after capture`, with `, on its way there from 95 ms` while it falls), at most
  every ten seconds per listener unless it rose by more than 5 ms.
- No admission limit or eviction: a listener that stops draining gets nothing
  more until it drains.
- **Codec** (Automatic, PCM or Opus) uses the SDK's `codecs` option. PCM reaches a listener about 6 ms sooner
  than Opus: no frame to fill, no encoder lookahead. It takes about four times the bandwidth, too much for a
  slow link. On Automatic, `LivePlayer` offers PCM first, then Opus, when Core is on its network: Core has
  answered one of its page's requests in under 10 ms since the page connected, less than the round trip through
  a VPN. The browser times that (Resource Timing), as a busy page sees an answer late. From farther away, and in `SendspinPlayer`, Opus comes first where the browser can play it: Firefox takes only PCM, and so does Chrome on Couch's plain HTTP address. Core gives a
  listener its first offer, except that one that prefers PCM and takes Opus too gets Opus once ten of the
  source's listeners, over all its Playbacks, have PCM. It keeps its codec while it listens. A player that asks
  for a codec itself (Sendspin's `format`) gets it, also as the eleventh on PCM.
- On Android, relaxed sound plays on the SDK's estimated audio clock, as the SDK
  plays on Cast receivers: Couch hides `AudioContext.getOutputTimestamp()` from
  the page, the case the SDK falls back from. Live keeps them: the SDK's player
  places by them, which on the rig's phone matched its placement within 1 ms.
  That estimate follows what `currentTime` reads, and a phone's output takes 1,024
  frames at a time at uneven gaps, so it reads up to 30 ms late and the player hunts
  after it. Couch gives it the highest reading of the last two seconds instead, of a
  look after each step of the output (`sendspin.ts` `steadyClock`), which also comes
  while a browser holds the page's timers back. It also asks for a `playback` context, which opens Android's
  power saving output. Every other hint opens the low latency one, whose buffer Chrome
  keeps at two pieces of 4 ms (`aaudio_stream_wrapper.cc`): its callback comes
  later than that now and then, and the sound falls behind each time. The power saving output is heard later than Android tells: 29 ms on that
  phone, which Couch allows for (`untoldMs`). No other phone has been measured.
- On computers, a group's player asks for a `playback` context and Live's for an
  `interactive` one. In Chrome and Couch's app that is 1,024 frames against 512 on
  Linux and 128 in the Mac app: with 512, a group loses sound beside heavy work. A group
  is sent ahead, so the delay costs it nothing. Firefox and Safari don't use the hint.
- On macOS, the Couch app plays Live and FX in 128-frame buffers (Chromium's
  `audio-buffer-size=128`). A media element on its own keeps
  Chromium's 1,024 frames, and one that plays a live track 10 ms. With the
  `AudioOutputControllerRequestBeforeRead` feature, every sound plays in the
  callback that asked for it, not one of its buffers later.
- On Linux, the Couch app turns on that feature alone: Live is heard 11 ms sooner,
  one of Chromium's 512-frame buffers. It keeps Chromium's sizes, as there
  `audio-buffer-size` counts for every sound of the app, also for songs and films
  that ask for a larger buffer (`audio_manager_pulse.cc`). Windows keeps its
  device period because WASAPI can glitch with mismatched sizes.
- Mac native inputs with more than two channels offer **Input channels**: an
  adjacent stereo pair or one channel as mono, selected with PortAudio's
  `PaMacCore_SetupChannelMap`. An unavailable selection fails; it never
  substitutes another input.

## Checks

The Live integrations (`sendspin-sdk`, `capture-continuity`, `audio-isolation`,
`audio-authorization`, `scheduled-capture`, `live-audience`, `live-delivery`,
`live-lifecycle`) need FFmpeg; run them on Node as [Checks](ci.md#integration-tests)
describes. Physical timing needs real devices: the SDK's clock agreement isn't
input-to-ear latency.
