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

- A relaxed share keeps at least one second of lead. Live has no shared delay:
  every chunk is stamped at its capture time, and each listener plays it at its
  own step (below). Settings saved with the old **Playback buffer floor** still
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
  that, and later only corrects it to the median of thirty seconds once that's
  3 ms away. Each time the context runs again it begins afresh, as the output may
  be another: it plays once it has read for 60 ms, by the median of what it has
  until the half second is read. An output that changes while it plays (Bluetooth)
  shows as five seconds more than 50 ms off, and it begins there by what it just
  read.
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
  - `SendspinPlayer`: the latency its context reports
    (`syncInfo.outputLatencyMs`), a render callback and 128 frames (`live-loss.ts`
    `liveJumpMs`). The player drops a chunk whose start the render clock has
    passed, and that clock moves a callback at a time, in whole blocks of 128
    frames. The callback is `baseLatency`, or where that's a block at most (WebKit,
    Firefox) the longest jump two chunks running saw the clock make. It's declared
    as soon as it grows. The player's own batch would hold a chunk for 15 ms
    (`scheduler.js` `scheduleQueueProcessing`), so Couch has it start each Live
    chunk as it arrives (`processAudioQueue`), and keep none while its context
    doesn't run (a phone waiting for its tap). When the context
    stops, Couch resets the player's estimate of the output's clock, which would
    run up to 100 ms ahead of it (`clock-source.js`).

  Plus how late its chunks arrive, measured before its first sound (below).
  Where the browser reports no output position, the first reading waits for one
  that includes an output latency (or the same twice, on a browser that reports
  none). Later, the median of the last five raises it only when it outgrows it
  by more than 5 ms. With the SDK's player a report that rose counts at once when
  it drops a chunk.
- Before its first sound a listener measures its network. It declares 0, and
  Core sends it every chunk stamped a second past the input side (far past any
  need; it only decides which chunks Core sends). It plays none of them: each
  decoded chunk is measured and dropped (`LiveFeed.play`, or `live-loss.ts`
  in front of the SDK's `AudioScheduler`). A chunk arrived as late as Core's
  `send_ahead` less its stamp's distance on the synced clock once decoded: the
  network, the page and decoding, plus any clock error, which its playback has
  too. It doesn't depend on the stamp, and Core's input side isn't in it. After
  five seconds measured (as many as the output side's median takes) it adds
  the second latest of those seconds' latest arrivals to its need, to the
  nearest ms: lateness two seconds reached, as steps use, so one second's stall
  doesn't set it. At 200 chunks a second that's about the 99.9th percentile;
  any lower leaves chunks that would be lost in most seconds, a step at once.
  It's this device's network measured now, not a fixed allowance: a wired
  listener adds about nothing. Once it declares, Core places it and clears its
  stream (Sendspin `stream/clear`), and the player plays from there. It hears
  nothing for its first five seconds or so ("Waiting for audio…"), then starts
  at its step, where a listener that learned by losing chunks reached only
  after one to four minutes of gaps on the rig.
- `LivePlayer`'s worklet counts lost chunks: a chunk is lost when it arrives
  after its first sample was due, either its frame passed or the sound before
  it ran out and its stamp follows on from that sound's (Core sent nothing in
  between). A lost chunk also measures how late it was: how long after its
  first sample was due it reached the worklet, network, decoding and the page's
  own work included. A chunk the shared ring has no room for until its time, as
  the worklet stopped reading it, is lost too.
- The SDK's player drops a late chunk silently, so with it Couch
  counts them chunk by chunk (`live-loss.ts`), wrapping the SDK's exported `AudioScheduler`
  and Web Audio's `createBuffer`, `getChannelData` and `start`. A chunk is lost
  when its start, the stamp less the output latency and Sync delay, passed more
  than 100 ms ago and the player never started it, or when it starts after a
  silence though its stamp follows on from the chunk before. A dropped chunk's
  lateness is how far its start had passed at the batch that dropped it
  (Couch wraps `processAudioQueue`); a chunk started after a silence has none.
  Chunks the player discards in a guarded cutover (its private
  `performGuardedCutover`, which starts nothing for 0.3 s after a sync
  recorrection or a Sync delay or clock change) never count.
- With either player, chunks Core never sent, a step's changeover, chunks a
  stream clear discarded, chunks it measured before its first sound, and
  anything in a second when the context wasn't running throughout or the clock
  isn't synced don't count.
- A Receiver that keeps losing chunks declares a late step (`nextLateSteps`)
  when loss recurs: the last ten seconds lost chunks in two separate spells, or
  three seconds running, or the last minute lost chunks in three separate
  spells (loss that keeps coming back, as late Wi-Fi arrivals do on a phone).
  One stall doesn't step: a burst's late chunks fall within two samples.
- Loss still running, in each of the last three seconds, is the clearest case
  for a step: it steps at once, without ten seconds of history or a pause, as
  late as the least late of those three seconds (what recurred every second),
  or the latest of them when all three were measured within 10 ms of each
  other (the lateness held, rather than drained). On the rig a phone that lost
  chunks in most seconds stayed at 115 ms with 65 gaps in three minutes: one
  running spell stepped 10 ms, and each step that didn't halve it paused.
- A step is as large as the lateness that recurred, rounded up to the next
  10 ms. A lost chunk's lateness is what a step must add for it to reach the
  player in time. Each spell is as
  late as its latest lost chunk, and the step follows the second latest of the
  spells that caused it, counting only spells with two clean seconds or more
  between them: one stall's loss can fall either side of a clean second, and a
  stall three seconds or more running is one spell. So one stall can't set a
  step however late or long it was, only lateness two spells apart reached; one
  stall steps 10 ms. Loss with no lateness measured (the sound ran out early,
  with nothing late) counts as 0, so it steps 10 ms too. On the rig,
  10 ms steps took the phone from 75 to 125 ms one step at a time, losing
  chunks at each; a step sized by the lateness reaches the same place in one.
- Core has applied a step when its chunks leave it half that step further
  ahead of their stamps (Sendspin's `send_ahead`, which Core writes as it sends,
  so the network can't move it). Core applies every step a listener asks for,
  short of its 5 s limit; one not seen within three seconds isn't judged.
- The SDK's player plays a step's first chunk where its last one ended and slews
  to it only while two of its limits hold (`scheduler.js`,
  `recorrection-monitor.js`): a chunk stamped 100 ms or more past the last one's
  end is placed again at once, and so is its sound once its smoothed sync error
  stays 30 ms or more for 0.4 s (a guarded cutover). Either is a gap as long as
  the step. A step shows as that sync error at once, so with the SDK's player a
  step is asked of Core 10 ms at a time: each part once Core applied the last
  and the player slewed to within 8 ms of it, so it never has more than 18 ms to
  slew. A part takes three to four seconds, 130 ms under a minute. Loss while the parts
  are asked and slewed to happens short of the step and isn't judged: the step
  is judged from once the player slewed to its last part. A player still 8 ms
  or more off ten seconds after a part (30 ms slews to 8 in under 8 s) is off
  for another reason, and the step ends with the parts Core applied. One that
  reports no sync error has slewed any part by then, and the next part follows.
- An applied step is judged when loss recurs after it: the chunks lost in the ten
  seconds that show it against those of the ten seconds that caused it. Half as
  many or fewer: it helped, and the next step follows. Spells over a minute
  never show that a step helped: each minute that recurs holds three or more.
  A step for running loss is judged only by running loss, its three seconds
  against the three that caused it, and it helped once a second after it is
  clean (the loss stopped running), whatever loss comes later. On the rig,
  judging it by ten seconds or by spells paused a phone whose 30 ms step had
  cut its loss for 168 s. Otherwise no step for a while; after that, recurring
  loss steps again. Running loss doesn't wait: a step for it that didn't help
  counts as one, but the next follows at once. Each 10 ms of steps that didn't
  help pauses 24 s, then 48, 96, 192, then at most 384 s, and a larger step
  pauses as long as its 10 ms parts would one after another, up to 384 s
  (40 ms: 24 + 48 + 96 + 192 s). A step adds at most what 10 ms steps that
  don't help could add in an hour, less the 10 ms parts whose pauses fell in
  the hour before it: 130 ms at first, then as little as 10 ms. That also
  keeps every step under the 200 ms at which the worklet places its sound
  again at once instead of slewing. Steps add at most 130 ms in a listen's
  first hour and 90 ms in any hour after (one 10 ms step each 384 s). So loss
  no step changes, running or not, climbs no faster than with 10 ms steps that
  pause, however late, and loss a step would cure waits at most 6.4 minutes. A
  step that helped, or sixteen minutes with no recurring loss, starts the
  pauses from 24 s again, but not the hour: a step can halve the loss by
  chance, and what a step added comes back only as it falls out of the hour. A step after which loss doesn't recur is
  never doubted. Pauses last only as long as the listen. The worklet takes a
  step by playing 0.3 % slower: 10 ms later every 3.3 s. So does the SDK's player.
- Each listen starts with no late steps and learns its own: nothing is
  remembered across listens, so a step one listen needed never holds a later
  one back, and loss no step cures can't climb across joins.
- Core measures its own input-side time per run and wire (Opus and PCM frames
  fill at their own pace): capture to the chunk reaching Core from the encoder,
  the highest of each second. The first second doesn't count: it holds what was
  captured while the encoder started. The next one sets it. After that it rises
  only when the median of the last 30 seconds outgrows it by more than a step,
  so a few slow seconds on Core's host move nobody. A rise reaches listeners
  5 ms every two seconds, so both players slew through it instead of jumping.
  It never falls during a run.
- Each listener plays at its declaration, Sync delay and its wire's input-side
  time, rounded up to the next 5 ms step: the same chunks, stamped later for
  it. Listeners whose needs round up to the same step play together; others a
  few ms apart. It hears
  nothing until the input-side time and its own need are known, so it moves
  once; meanwhile Couch's own listener gets its chunks to measure, and the
  Playback waits for audio until one listener plays. Its step only rises while it listens; Core forgets
  it when it leaves, when its session ends or is replaced (a reload starts with
  no late steps), or when the input restarts. When
  the capture restarts, the last input-side time stands in until the new
  encoder's is measured, so listeners keep their steps. A player that reports
  its state without declaring a buffer (another Sendspin player) needs at least
  the input-side time. A rise is a short slew or gap for that listener only.
  Core keeps each chunk until the latest listener has played it.
- Sync is only as good as the browser's output-latency report; Couch can't
  correct a misreported output delay. A listener whose network or page gets
  worse after it measured loses chunks to it and steps itself later.
- Couch's log gets one line each time a wire's input side changes
  (`live input side opus: 26 ms`, with `, rising to 35 ms` while a rise is
  under way) and one when a listener's declaration or step
  changes (`live listener "Name" opus: declares 55 ms, input side 26 ms, plays
  85 ms after capture`), at most every ten seconds per listener
  unless its step rose.
- No admission limit or eviction: a listener that stops draining gets nothing
  more until it drains.
- **Codec** (Automatic, PCM or Opus) uses the SDK's `codecs` option. PCM reaches a listener about 6 ms sooner
  than Opus: no frame to fill, no encoder lookahead. It takes about four times the bandwidth, too much for a
  slow link. On Automatic, `LivePlayer` offers PCM first, then Opus, when Core is on its network: Core has
  answered one of its page's requests in under 10 ms since the page connected, less than the round trip through
  a VPN. From farther away, and in `SendspinPlayer`, Opus comes first where the browser can play it: Firefox takes only PCM, and so does Chrome on Couch's plain HTTP address. Core gives a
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
- On macOS, desktop listeners request Chromium's `audio-buffer-size=128`. Linux
  keeps the default until measured there; Windows keeps its device period because
  WASAPI can glitch with mismatched sizes.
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
