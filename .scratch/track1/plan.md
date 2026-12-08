# Track 1: next preview — inventory and plan (phase 1)

Base: `origin/main` (d9864fb9) with #1011 (bba8e61e) reverted. Nothing pushed, no PRs, nothing on main.

Every commit, classified: [classification.md](classification.md) (152 of #1011's own commits; the other 77 in
`pr-1011` are #1009's, already on main; plus 101 round-2 commits).

## How this was checked

- Round 1 ran on the Mac's scratch worktree; council round 2 was finished on pve1 (Linux) in
  `/home/avoid/.t3/worktrees/couch/chore-track1-preview-plan`, branch `track1/trial` (pushed to origin with
  `track1/revert-1011` and `track1/notes`).
  - `track1/revert-1011` = origin/main + `git revert bba8e61e`. Clean revert, no conflicts. Its tree equals
    d106caa5 plus #1026's `docs/providers.md` (`git diff --stat d106caa5 track1/revert-1011` shows only that file).
    #1026 describes `src/server/pass-through.ts`'s probe, which #1011 never touched, so the doc stays true.
  - `track1/trial` = the PRs below stacked as one commit each (PR 1–20 and 10b: 21 commits). Every commit on its
    own passes `fmt:check`, `lint`, `typecheck` and `knip` (`git rebase -x`). On the whole stack: `bun run check`
    510 pass / 0 fail, and the full `bun run test:integration` (relay built first with `bun scripts/build-relay.ts`):
    see "Test results" below.
  - Tests that fail on the reverted main without their fix, so the bug is real there: PR 9, PR 11 and PR 14 (round 1),
    PR 13's "already playing carries on" check, PR 20's live-audience test, and `history-provider-url` for PR 7's
    first version (2 failures, fixed by the council round).
## UX audit fixes (PR 21–29, plus a new commit on #1047)

Behaviour only. Each is its own branch; bodies in pr-bodies.md, entries in prs.json; before/after images in
`/home/avoid/.t3/worktrees/couch/t3-476b3c8c-aae96d953ebe807c/.scratch/shots/track1-ux/`.
- #1047 (pr-19) + 48387c74: no Webpage/Direct media choice for any pasted link; a media file plays as itself.
- pr-21 on pr-19: Choose how to play only for a link that plays. pr-22: Quality only for video. pr-23: Try again only
  for errors that can pass (Core marks `lasting`). pr-24 on pr-08: a failed item doesn't lead Home. pr-25 on pr-21:
  offline Twitch channel says Offline, offers Open. pr-26 on pr-15: a live channel page's Play plays the stream. pr-27 on
  pr-25: a pasted live channel leads with Play (Enter plays it). pr-28: pasted YouTube/RaiPlay/Twitch links named by
  title. pr-29: an artist search leads with the artist, not an archive episode named after them.
- Audit #7 split in two (pr-26, pr-27): its two halves live in different stacks (pr-15's SearchOnlineResults,
  pr-25's channel-live hook).

## PR branches (from cd9d5fce)

One branch per PR, `track1/pr-NN-slug` = its base + exactly one commit; list, bases and bodies in
[prs.json](prs.json). Stacked: 04 → 05 → 06; 07 → 08 → 11; 15 on 07; 14 and 20 on 11. The rest sit on
`track1/revert-1011`. Each branch passes `bun run check` on its own (505–507 unit tests) and the integration suites its
commit touches (history-provider-url, server-selection, live-audience, live-outputs, live-input, provider-resume; all
pass; raiplay-preview skips without network). PR 0 (`track1/revert-1011`) passes `bun run check` (505).

## Real-app follow-up, on 426e1a82

- PR 2: the Settings breadcrumb (the Couch's name above each page's heading) wraps instead of truncating. Measured in
  Chromium at 390 px with a 56-character name: 410 px before, 390 px after on all six Settings pages.
- PR 12: RaiPlay's season label with a one-digit season ("St 1 Ep 1 - Mare fuori") is stripped too; media-hierarchy has
  that case.

## Council round 3 (last), on 6cc92035

- PR 9: recovery through an intermediate `loading` report keeps the place too (Core remembers the Playback that
  errored); provider-resume's case has the loading step and fails on main (5 instead of 42).
- PR 15: retitled "…while it plays" (this window's Playback, here or on the TV); after the last episode, Play all and
  Play on no longer restart the series.
- PR 16: a picture is held from its read until the artwork releases it; nothing revokes it in between.
- PR 12: season-label stripping only for RaiPlay items (url, source, collection or creator on RaiPlay).
- PR 4: the player owns its full screen from the request on; native-media.md says "leaves a full screen it entered".
- PR 5: outside the app, Now Playing's silent element starts only when this device plays the sound (the app keeps the
  owner's controller-window choice); stale "a station can't use" comment fixed.
- PR 18: usePaletteHits no longer returns the unread `typed`.
- Left out, noted in PR 7/8 bodies: a finished programme twice in Played recently; another link of the playing
  programme in Continue.
- PR bodies: [pr-bodies.md](pr-bodies.md).

## Test results, round 3 (pve1, final track1/trial)

- Each of the 21 commits passes fmt/lint/typecheck/knip on its own; `bun run check` 510 pass, 0 fail.
- Full `bun run test:integration` (relay built, Go 1.27.2 via mise): 609 tests, 551 pass, 56 skipped, 2 failed, both
  in `tv-diagnose`, which Track 1 doesn't touch:
  - "credentials in failures… never reach either report": pre-existing Linux path redaction failure (fails on the
    plain revert base too).
  - "one hung observation times out alone…": timing flake under full-suite load (3.2 s); passes in 3 reruns of the
    file alone.

## Test results, round 2 (pve1, 6cc92035)

- `bun run check`: 510 pass, 0 fail (fmt, lint, typecheck, knip, unit). Each of the 21 commits on its own also passes
  fmt/lint/typecheck/knip.
- Full `bun run test:integration`, relay built with Go 1.27.2: 609 tests, 551 pass, 56 skipped (need real UxPlay,
  GStreamer, network extractors…), 2 failed:
  - `live-input` "live playback uses ordinary controls and queue…": caused by PR 20's first port, which gave the
    publisher its Play back even though it had queued an ordinary item on the receiver. Fixed: PR 20 now gives Play
    back only when the share leaves nothing queued there. `live-input` + `live-audience` rerun: 13/13.
  - `tv-diagnose` "credentials in failures… never reach either report": **pre-existing**, fails the same on the plain
    revert base (5a1a7f43) on pve1: a `/home/SECRET-USER/x` path in the dpkg-query reason isn't redacted to `[path]`
    on this Linux host. Not touched by Track 1; worth its own issue.

- Not done yet (phase 2): `bun run app` with real media, a phone-sized browser, a Mac for PR 4–6.

**Branch names:** the 4 Mac-only commits (2bd15faa, 8b5c2ade, ab23d274, e64e4384) are on the local branch
`fix/ux-follow-up-issues` (worktree `t3-32ff7dc5…`, at e64e4384, 4 ahead of origin's 2f73dc99), not on
`fix/ux-follow-up-issues-1`, which sits at main d9864fb9 in worktree `t3-8df10a4c…`. Nothing was changed on either.

## PR 0 — Revert #1011

- Title: **Go back to Home, the player and Where it plays as they were in preview.11, while their redesign continues**
  (or plainly "Revert the redesign of Home, the player and Where it plays (#1011)").
- `git revert bba8e61e` on a branch off main. 227 files, +5,998 / −16,844. Clean.
- Stories: the revert puts back d106caa5's text of the 12 stories #1011 edited (everyone-adds-to-up-next,
  host-and-control-from-anything, join-a-couch, late-film-quiet-house, make-it-ours, movie-night,
  music-through-the-house, my-own-thing-then-the-tv, my-screen-on-the-tv, radio-and-whats-this-song,
  sound-on-every-speaker, the-gig-in-your-ears) and drops GLOSSARY's **Group**. That text describes the reverted
  code (Earlier/Later, Sync…, "Stop sharing", "There's no way to mark something as watched", "There's no input
  level meter"), so **no story edit is needed in PR 0**. The story changes come back with Track 2.
- Tests: `bun run check`; `bun run test:integration` (all, it removes Core code).
- See it: `COUCH_DATA_DIR=/tmp/couch-t1 COUCH_PORT=4321 bun run app` → bottom now-playing bar, old Home, old Where
  it plays.
- Risk: low for code (exact tree of d106caa5). See "Track 2 must revert the revert" below.

## The PRs, in order

Size = lines changed on the trial branch. Each: `bun run check` first. "See it" uses `bun run app` with its own
`COUCH_DATA_DIR`/`COUCH_PORT` (not 4100/4320).

| # | Title (release note) | From | Files | Size | Risk |
|---|---|---|---|---|---|
| 1 | Let people choose Original again in Playback's audio and subtitle languages | dc81be3d | PlaybackPreferences.tsx | 15 | low |
| 2 | Let long Couch and device names wrap in Settings instead of widening the phone | 7bd6e0f6 (not ScopeLine / Couch-name row) | SettingsRow, DevicesSettings, RadioSettings | 16 | low |
| 3 | Find a station by part of its name in a Radio search | 5ccbac2f (search.ts only) | search.ts | 9 | low |
| 4 | Make the player's Full screen button follow the window, and leave full screen when leaving the player | 9f30d955 + ca9a371b (app, hook, PlayerPage); leaving the player leaves only a full screen the player entered | app/main.ts, app/preload.ts, app-bridge.ts, usePlayerFullscreen.ts, PlayerPage.tsx, native-media.md | 181 | medium |
| 5 | Show what Couch plays in the system's Now Playing and answer the media keys while synced sound or Live plays | media-session.ts of 2fc6c548, b747794c, ba002f78, 2e100a4d, 8f1c0a18, 2ea207ac; Twitch check accepts `web:` | media-session.ts, native-media.md | 142 | medium. **Behaviour change for the PR body:** a window that only controls the TV also takes Now Playing and the media keys (owner chose to keep it) |
| 6 | Give the tray Couch's status, Pair a device, sharing and updates | tray part of 2fc6c548 + ccf14502; #1011's story line | app/tray.ts (new), main, preload, app-bridge, tray-status.ts (new), devices route `?pair`, CouchPages, DevicesSettings, share.ts, AppShell, LiveSharingStatus, host-and-control-from-anything.md | 349 | medium |
| 7 | Show a programme once on Home when it played from links with extras, such as a YouTube share's | af740910 + c8d6dea8 + 65b6fad2, by hand (not f03ce1fa). `providerMediaPage` drops only YouTube's `si`/`t`; any other extra or a fragment has no public page. Non-provider items dedupe by exact URL (`keyOf`) | catalog.ts, providers.ts, provider-progress.ts, HomePage.tsx, source-journeys test | 98 | low–medium (privacy boundary) |
| 8 | Keep what plays on another device out of Continue | mediaId hunks of 195899b7 + HomePage filter, by hand (not 05a2a86c); filtered before the Continue hero is chosen | hub.ts, protocol.ts, HomePage.tsx | 22 | low |
| 9 | Keep a video's place for Continue when it plays on after an error | c1952c27; its test moved into provider-resume.integration.ts | session.ts, provider-resume.integration.ts | 53 | low |
| 10 | End the stopped sharing and removed listener notices with a full stop | 1ff07120 (clean) | hub.ts | 4 | low (could ride with PR 11) |
| 10b | Keep the Live listener test's sampling to its own ticks (test only) | a92436fb (clean) | sendspin-route.test.ts | 7 | none |
| 11 | Let the device that shares see who receives its share, privately too | 2c00291b (clean after PR 8) | hub.ts, live-audience/live-outputs tests | 45 | low–medium (privacy boundary) |
| 12 | Link RaiPlay episodes found by search to their programme, and name RaiPlay's seasons and episodes without its season labels | ba29f26b, raiplay hunks of 2ceae64b, 2bd15faa (incl. `mediaSubtitle` stripping, so saved items are cleaned too), ContentSet filter of 2283bdf2 | raiplay.ts, providers.ts, MediaContext.tsx, media-hierarchy test | 125 | low |
| 13 | Let stations and live streams pause, and resume them at their live edge | eeef1389 (transport/renderer/mpv/test) + f4f96758 (minus design.md); reloads only when actually paused | PlaybackTransport.tsx, renderer.ts, mpv.ts, architecture.md, playback-status + renderer-hls tests | 72 | medium |
| 14 | Play on a receiver that shows someone's private share starts there without the sharer | one line of 183e3c8b + its test without `outputs` | hub.ts, live-outputs test | 64 | low–medium |
| 15 | Offer a series' next episode on its page while it plays | 2283bdf2 (provider-progress, call site), reworked: the episode after the one playing, or none after the last; never it or an earlier one, and no anime resume or season Play over it | provider-progress.ts, SearchOnlineResults.tsx, test | 74 | low (needs PR 7) |
| 16 | Read a picture through Couch when its host refuses the browser, so RaiPlay's show on phones | 8b5c2ade + MediaArtwork fallback, by hand. Cache checked before a read; a picture an artwork shows is never revoked; `useArtRatio` measures the blob: picture | artwork-light.ts, MediaArtwork.tsx | 104 | low–medium |
| 17 | Show a video's picture on a device that joined a station with its Sound key | ef250f75 (clean) | where-it-plays.ts, where-it-plays-rules test | 27 | low |
| 18 | Make Enter in Search open the results, playing a suggestion only once it's chosen | efa95115, logic only: no field focus edge (78f55bc7/05cd9bc0), skeleton tint, phone blur or design.md line | HeaderSearch.tsx | 40 | low–medium (behaviour change; owner approved) |
| 19 | Drop the Direct media choice for a pasted page Couch only opens, such as a Mixcloud playlist | c6e46a27, by hand on main's PastedLink (its "Open as" row shows only where the link plays) | PastedLink.tsx | 9 | low |
| 20 | Give a device that shared Live its own Play back once the share ends, instead of the speaker it shared to | c0596adb's hub `ended` hunk + its live-audience test (195899b7 stays deferred), narrowed: only when the share leaves nothing queued on that playback (live-input's test queues an ordinary item there and keeps control) | hub.ts, live-audience test | 34 | low–medium |

Order/dependencies: 4 → 5 → 6 (same app files and native-media.md). 7 → 8 → 15 (HomePage, providers.ts,
`mediaIdentity`). 8 → 11 (adjacent lines in hub's private summary). 18, 19 and 20 sit on top but don't depend on the
others. The rest are independent.

### Per PR: tests and how to see it

1. Unit only. See it: Settings → Playback → Audio language: pick Italiano, then **Original** → it saves and shows
   checked (on main, ChoiceGroup ignores the empty value, so Original can't be chosen back).
2. Unit only. See it: rename a paired device to a 60-character word, open Settings → Devices at 390 px: the row
   wraps, no sideways scroll. Check the bug first on the reverted main at 390 px; if it doesn't reproduce, drop the PR.
3. Unit only. See it: Search, Radio chip, type `Northw` (or part of a built-in station's name) → the station shows.
4. Unit only (no app tests). See it on a Mac: full player → Full screen; then the green button, View → Toggle Full
   Screen, Ctrl-Cmd-F, Escape: the button's icon always matches; leaving the player leaves full screen; reload
   leaves it. Also in a browser tab (Fullscreen API path). An older app joined as Another Couch falls back to the
   Fullscreen API.
5. Unit only. See it on a Mac: play a radio station and a YouTube video on synced sound (two devices) → Control
   Centre's Now Playing shows title/artist/artwork; F7–F9 work; pause and wait a minute: it stays; a window that only
   controls the TV also shows it; the Mac still sleeps (`pmset -g assertions` shows no audio assertion from the
   silent element); a phone browser does not claim Now Playing.
6. Unit only. See it on a Mac and Linux: tray menu shows the Couch name, connection, Share on network; **Pair a
   device…** (admin) opens Devices with the code; share the screen → icon gets a dot, **Stop sharing** works with the
   window hidden; Check for updates. Story: the commit puts #1011's line back in host-and-control-from-anything
   ("Couch's icon in the menu bar or tray opens it, pairs a device, stops sharing and updates"); owner approves it.
7. `bun run test tests/source-journeys.test.ts`; `test:integration history-provider-url` (a `&token=` or `#…` link
   gets no public history URL). See it: play `youtube.com/watch?v=X&si=…` part-way, then the plain
   link → Continue shows it once; Played recently and For later don't repeat it. Home's Stage still leads with what
   plays (main's rule; f03ce1fa is not taken).
8. `test:integration server-selection live-audience live-outputs`. See it: play a film on the TV from the phone,
   then on the laptop look at another Playback → laptop's Home neither leads with the film the TV is playing nor
   offers it in Continue.
9. `test:integration provider-resume`. See it: a source refused direct then relayed (any item whose first load
   errors) → stop half-way → it's in Continue at the right place.
10. None. Copy only.
11. `test:integration live-audience live-outputs`. See it: share the laptop's screen, a phone plays it privately →
    the laptop's share line counts and names the phone; a third device still sees nothing of it.
12. `bun run test tests/media-hierarchy.test.ts`. See it: Search "Blob" (RaiPlay) → play an episode → its menu has
    **Go to Blob**, no "Go to Puntate"; a programme's seasons read "Blob 9", not "Blob 9 - Puntate"; captions don't
    start with "St 2026/27 -".
13. `bun run test tests/renderer-hls.test.ts tests/playback-status.test.ts`. See it: a station and a Twitch live
    stream: Pause is enabled, Play resumes at "now" (not where paused); pressing Play while it plays doesn't reload it; a station on synced sound across two
    devices; an MPEG-2 Live TV channel in mpv on the host. Note: the story and docs never promised stations can't
    pause; architecture.md gets the new sentence.
14. `test:integration live-outputs`. See it: laptop shares its screen privately to the TV; from the phone, Play on
    the TV → the new item plays on the TV alone and the share stays held with its programme.
15. `bun run test tests/source-journeys.test.ts`. See it: play episode 3 of a series here, open the series page →
    its Play offers episode 4, not 3 or an earlier unfinished one; with the last episode playing, no episode is offered.
    Same on an AnimeSaturn/AnimeUnity series.
16. Unit only. See it on a phone-sized browser (and a real phone if possible): RaiPlay's front page and a programme
    → pictures show instead of typeset covers.
17. `bun run test tests/where-it-plays-rules.test.ts`. See it: a station plays on the TV; in Where it plays turn on
    a laptop's **Sound** → then play a video next → the laptop shows its picture.
18. Unit only. See it: type `nts` in Search and press Enter at once → the results page opens; nothing plays. Arrow
    down to a suggestion and Enter → it plays or opens. A pasted link still does its first verb on Enter.
19. Unit only. See it: paste a Mixcloud user's playlist link → the page offers Open page, no "Open as" Webpage /
    Direct media row; a YouTube link still has it.
20. `test:integration live-audience`. See it: the laptop shares Live audio to a speaker, which makes the laptop control
    the speaker; End sharing → the laptop's Play is its own again.

## Left out (and why)

- **f03ce1fa** — caused the "radio spawns into place" regression; main keeps its Home Stage rule.
- **Followed Home sections** (05b6c143 … 43defe2e, 4048ec69) — a feature built on #1011's Home (Browse line, section
  "…", Edit Home at its foot); about 1,100 client lines, new visible UI on main → **Q2**.
- **Play destination** (195899b7 + 15d12097) — real bug on main (after visiting Remote, or while looking at another
  Playback, Play can go to the TV), but the fix is a new Core selection model (`targets` vs `inView`, ~250 hub lines)
  written on #1011's hub (`chosen` outputs, `ownShares`, `released`). A small redo of 15d12097 on main fails its own
  test (the window ends up controlling the TV after Remote closes) → **Q3**. Its `pagehide` client hunk alone is
  portable but fixes nothing on its own.
- **05a2a86c** — corrects #1011's "It's in Continue" Stop text, which main doesn't have.
- **ab23d274** — renames #1011's own "On now"; main never said it.
- **67f6a068 / Copy link, Mark as watched, Remove from Continue** — only exist in #1011's menus (ea0a32ae). Track 2;
  keep `publicPageUrl` as the boundary when Copy link ships.
- **Mixer groups, Play on picture/sound, Undo restoreOutputs, source rooms** — features tied to the side player,
  desk and rooms. Track 2. (#1011's server/shared ~800 lines are almost all these: hub.ts `restoreOutputs`,
  `saveGroup`, `chosen`; validation.ts; protocol.ts `PlayOn`, `restoreOutputs`; mixer-groups.ts; session.ts
  `playPaused` and the 11 s Undo window; for-later.ts's `reservePlay` removal is Play on plumbing; progress.ts
  `keepsProgress` is a refactor for the Stop message.)
- **Error copy** (dcb48efd `coreSentence`, b04cfde0 `copy.ts`) — refactor and wording for #1011's problem places;
  main's `failed()` already shows Core's sentence.
- **5a718945 server half** (404 "Missing") — PR 16's fallback doesn't need it; the client half is #1011 UI.
- **2ceae64b's other server hunks** — Up next showing a queued item's length before it loads (enqueueProvider
  `duration`, hub `durationOf` from eeef1389) is a small feature with no UI need on main; RaiPlay programme subtitle
  "channel · year" and `archiveStationSite` serve #1011's rooms and menus.
- **37bd628d, 9b52a314, f60d983d, 39d96e11, and c0596adb apart from PR 20's hunk** — follow-ups of #1011's Home, desk
  and groups.
- **From efa95115 (PR 18):** the phone keyboard closing after a search, the palette skeleton's tint and foot ground, and
  its design.md line: focus/visual or design-system changes, Track 2.

## What the owner might be missing

1. **Track 2 must revert the revert.** `fix/ux-follow-up-issues` is built on bba8e61e. Once main has PR 0, merging
   Track 2 into main brings only round 2's changes, not #1011 itself (git sees bba8e61e as already merged and then
   undone). Track 2 lands by first reverting PR 0's revert commit (or rebasing onto main and re-applying #1011).
   Track 1's ports (HomePage, media-session, hub, raiplay, app/main) will then conflict with Track 2's versions of
   the same lines; resolve in Track 2's favour where it already has the fix.
2. **Compared with preview.11 and main up to d106caa5, nothing regresses**: the reverted tree is d106caa5 + a doc.
   Compared with a build of main after bba8e61e (if the owner ran one), these vanish until Track 2: side player and
   lit room, Mixer groups, Add to Home sections, source rooms (RaiPlay front page, Twitch categories, A to Z), Play on
   with Undo, Copy link, Mark as watched / Remove from Continue, message placement, Player side, the input level
   meter. Now Playing, the tray and fullscreen come back with PR 4–6.
3. **Data left by a #1011 build** (harmless): a `mixer_groups` table in Core's SQLite and localStorage keys for
   followed sections, Player side and message placement. Unused after the revert; Track 2 reads them again, so keep
   their format if it ships.
4. **Names change back**: AirPlay's shared source reads "AirPlay · {sender}" again, and default share names
   "{device} · Screen" (#1011 had "AirPlay from…", "{device} screen").
5. **Release note for the next preview** (main since preview.11: #995 Windows updates past Smart App Control, #999
   updater tests, #1003, #1008, #1009, #1010 stories, #1026 doc, plus Track 1):
   - #1009's story *Find and play anything* is `wip`; move it to `preview` in the release PR (AGENTS allows a status
     move).
   - #1009 known gaps still open: Mixcloud and Twitch dates on Home read `2026-01-22` (the fix was left to #1011's
     Home rework, now reverted); Enter after a space goes to See all; results-page chips scroll away on desktop;
     `SearchPanel.tsx` and `HeaderSearch.tsx` are over 1,000 lines (CODING_STANDARDS asks ~500).
   - #1008: Twitch on the TV not re-measured; RaiPlay's live fallback plays uncapped; in a synced group a screen
     that can't play VP9 may play lower than the Quality row says.
   - #1003 still not reported: IPTV/radio/source-preparation failures, the client's live-player `console.error`,
     Core run without the app, Smart App Control refusals after quit.
   - #1011's own follow-ups are fixed by Track 1 on main: a phone playing a share privately is now visible to the
     sender (PR 11); RaiPlay episodes from search get their series link (PR 12).
6. **Unit test flake**: #1011 reported one `sendspin-route` failure on main that reads the real clock; a92436fb
   (PR 10b) fixes the Live listener sampling test in that file. On this machine the whole suite passed both with and
   without it, so I can't confirm it's the same test.
7. **fix/uxplay-pin (69d9a442)** is local only, in pve1's clone `/home/avoid/Code/avoid-quest/couch` ("Build UxPlay
   from its current master so AirPlay audio can follow the sender's time"); not on origin. Still held until tried
   with a real Apple device. Main's AirPlay receiver is UxPlay with the two patches in `native/airplay/`.
8. **Behaviour changes worth a line in the note**: stations and live streams can now pause (PR 13); the Mac stays
   in Now Playing while only controlling the TV (PR 5); Enter in Search opens the results instead of playing the top
   match (PR 18).
9. **Known issue for the note:** Play can go to the TV after visiting Remote or while looking at another Playback
   (the Play-destination fix, 195899b7 + 15d12097, is Track 2).

## Questions for the owner (answered)

Q1 tray: include. Q2 followed Home sections: Track 2. Q3 Play destination: known issue, Track 2.

### As first asked

- **Q1** Ship the tray (PR 6) in this preview, with #1011's one-line story change in *Host on my computer*?
  Default: **yes**.
- **Q2** Lift followed Home sections (Add to Home) into Track 1? It needs a new Add to Home button and Edit Home
  entry on main's Home, ~1,100 lines. Default: **no, leave to Track 2**.
- **Q3** The Play-destination bug (Play after Remote goes to the TV): carry 195899b7 + 15d12097 as one larger Core
  PR in Track 1, or leave to Track 2? Default: **leave to Track 2**, and say it in the release note's known issues.
