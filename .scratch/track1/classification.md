# Commit classification

Default for anything not called out: **UI — Track 2** (layout, look, copy, menus, Home/side-player/desk/rooms work that needs #1011's UI).

### #1011's own commits (152; the other 77 in pr-1011 are #1009's, already on main)

| Commit | Subject | Class |
|---|---|---|
| `db0f45b9` | Open each player panel from its own button and show Undo beside the control that caused it | UI — Track 2 |
| `54ea029a` | Anchor Queued to the control that queued it and hang panels from their button in narrow desktop windows | UI — Track 2 |
| `c8aadab4` | Keep the player's controls up while the TV's playback picker is open | UI — Track 2 |
| `ea672440` | Move the full player's Play, Next and a labelled Stop to a quiet bar at the bottom left | UI — Track 2 |
| `2c9802da` | Keep Stop's name on the narrowest phones by trimming its padding | UI — Track 2 |
| `f03ce1fa` | Show what plays once on Home, keep Stop in reach, and stop repeating Continue in Played recently | UI — skip: caused the 'radio spawns into place' Home regression |
| `af740910` | Know one programme across the links it played from on Home | MIXED → PR 7 (catalog.ts, providers.ts, provider-progress.ts, test; HomePage identity hunks only, not its Stage/isPlaying hunks) |
| `c8d6dea8` | Strip only YouTube's share extras from history links, and match For later by the same identity | MIXED → PR 7 (providers.ts YouTube-only extras, test, identityOf) |
| `65b6fad2` | Keep saved local items in For later while nothing web-based plays | FIX → PR 7 (one condition, folded in) |
| `cb2fb96a` | Open Home with a Browse line of doors to the sources, and edit Home from its foot | UI — Track 2 |
| `1db22ece` | Return Back to Browse's door, keep Browse where Discover had it, and show the next door on phones | UI — Track 2 |
| `fbdf2cb2` | Let Play on choose each device's picture and sound before anything starts | FEATURE: Play on picture/sound (hub, validation, protocol) — Track 2 |
| `183e3c8b` | Start Play on's chosen devices on one playback, and keep a held publisher out of a new mix | MIXED → PR 14: hub.ts `mixOf(playback).length > 1` line + test (without `outputs`); for-later/enqueue and Play-on outputs are Track 2 |
| `ab5ffcf4` | Send every channel Choose where it plays picks, from what can still play, and say what each row's Play and lock mean | FEATURE: Play on — Track 2 |
| `0d9e8b8f` | Say a lead device's playback stops where Play on replaces it, and note a locked channel only beside one that plays | FEATURE: Play on — Track 2 |
| `ee9b761a` | Say a programme pauses when Play on takes more than its lead device | FEATURE: Play on — Track 2 |
| `05b6c143` | Let people add a series, programme or channel to Home as a section that follows its list | FEATURE-small: followed sections (Q2) |
| `4048ec69` | Tell the client where a long anime's newest episodes are, a page before and the last page | FEATURE-small, only FollowShelf reads it → ships with followed sections (Q2), else leave |
| `75987179` | Show Undo in the toast corner nearest the control that caused it | UI — Track 2 |
| `a405ff66` | Fix Home's followed sections: Undo changes only its section, newest anime episodes, panels from their control, visible moves, and On Home for a followed channel | FEATURE-small: followed sections (Q2) |
| `5987d3c7` | Add a section from Edit Home, and keep the focus in Edit Home after Remove | FEATURE-small: followed sections (Q2) |
| `b82968da` | Match a followed YouTube channel by its tab address alone | FEATURE-small: followed sections (Q2) |
| `670034ad` | Let Add to Home's panel scroll when it is taller than the space beside its control | FEATURE-small: followed sections (Q2) |
| `a1e369e8` | Start Play on's chosen outputs against the incoming item, and offer saved stations without a picture | FEATURE: Play on — Track 2 |
| `5a040db7` | Keep a followed section's change on this page when storage can't save it | FEATURE-small: followed sections (Q2) |
| `53109d30` | Save Mixer groups and apply them to what plays | FEATURE: Mixer groups — Track 2 |
| `613ec00f` | Keep a Group's changes on the playback its preview showed, and never leave a device behind or the playback silent | FEATURE: groups — Track 2 |
| `7bb047e0` | Put back a radio receiver's hidden picture when a group is undone | FEATURE: groups — Track 2 |
| `22ffd4d3` | Undo a group by turning back exactly the channels it changed, from the Mixer as it is when Undo is pressed | FEATURE: groups — Track 2 |
| `35f57044` | Show who each setting is for: Settings by this device and by the Couch, General by intent, devices last | UI — Track 2 |
| `b35790f0` | Light the whole room from what plays, in the prototype's colours and expanded Mona Sans | UI — Track 2 |
| `b1908d6c` | Draw the Mixer as the prototype does: playback tabs, keys lit in each programme's colour, locks that say why, and groups in Play on | UI — Track 2 |
| `cc4a0134` | Now playing stands at the side of every screen, folds to a capsule, and is the dock on phones | UI — Track 2 |
| `72e58db6` | Light the room's spill from a vivid hue beside the lamp's when no other hue stands apart | UI — Track 2 |
| `953ed5e8` | Show every message as one ink pill in a place each device chooses, with Undo's time draining and confirmations optional | UI (messages; session.ts Undo window 10→11 s serves it) |
| `0980b607` | Give unchosen section tabs the 70% ink so they read over the light | UI — Track 2 |
| `143a0c43` | Make Home your shelf: Continue leads with what you stopped, and every section has the same menu | UI — Track 2 |
| `3374d4cc` | Show the room's blurred picture from Core, so a phone refused the artwork host still sees it | UI — Track 2 |
| `7bd6e0f6` | Let long Couch and device names wrap in Settings instead of widening the phone | MIXED → PR 2 (SettingsRow, DevicesSettings DeviceName, RadioSettings; not ScopeLine nor the Couch-name row, which only #1011 has) |
| `dc81be3d` | Show Original as selected in Playback and let people choose it again | FIX → PR 1 (drop `variant="segmented"`) |
| `b193b192` | Put Playback's choices beside their labels on wide screens, and its shared-source switch under Where it plays | UI — Track 2 |
| `b94b16b6` | Show the live capture sample rates side by side | UI — Track 2 |
| `9f30d955` | The full player's Full screen button always shows what the window is, and leaving the player leaves full screen | MIXED → PR 4 (app/main.ts, app/preload.ts, app-bridge.ts, usePlayerFullscreen.ts, native-media.md, PlayerPage: exit on unmount + drop `pending`); labels, Back to the side, UpdateCue are UI |
| `5ae6a228` | On the TV, make each device in Choose where it plays one stop whose OK opens its Picture and Sound, so a locked channel can say why | UI — Track 2 |
| `f209474c` | Keep a group's outcome and its Undo on the Mixer tab of the playback it changed | FEATURE: groups — Track 2 |
| `d9b78fa0` | Show a group's preview in Choose where it plays, with Use this group to fill the choice | FEATURE: groups — Track 2 |
| `9c6f81f7` | Show the item's picture in Choose where it plays, and Resume for an item partly played | UI — Track 2 |
| `3788837c` | Hide the Mixer's elapsed and total time on phones | UI — Track 2 |
| `e167e7a0` | While a station plays, the side player shows its notes where Up next would be | UI — Track 2 |
| `7743552e` | Stand the side player at the right by default, one Minimise to its capsule, and its picture opening the full player | UI (progress.ts keepsProgress refactor serves the new Stop message) |
| `ca9a371b` | Enter fullscreen only on a press, leave the player's fullscreen when a new page loads, and keep the update cue as it was | FIX → PR 4 (app/main.ts, app/preload.ts) |
| `0587ff59` | Open each source as a room: its doors, its lead and its lists, with the header's search narrowed to it | FEATURE: source rooms (raiplay.ts/twitch.ts room data) — Track 2 |
| `2483f9f5` | An A to Z RaiPlay lists as empty says so | FEATURE: rooms — Track 2 |
| `427e9877` | Put a TV's focus on Continue's lead when Home opens, and let the first arrow leave Home's hidden heading | UI — Track 2 |
| `bd12813a` | Open the TV's Continue lead menu from its artwork, with Save in it | UI — Track 2 |
| `aed44647` | Name the device Continue's Resume plays on when it plays elsewhere | UI — Track 2 |
| `00d50d97` | Keep Continue's lead in a followed section while Continue is hidden | FEATURE-small: followed sections (Q2) |
| `cd68087b` | Add a section lists the series, programmes and channels you've played and saved | FEATURE-small: followed sections (Q2) |
| `a7c23269` | Give the Browse line the same section menu as every Home section | UI — Track 2 |
| `e2724e7e` | Open a Home section's menu as a sheet on phones | UI — Track 2 |
| `d4445347` | Bring Home's section spacing, phone Browse doors and the TV's Continue lead to the prototype's sizes | UI — Track 2 |
| `b04cfde0` | Show each problem where it belongs: a shelf or setting in its own place, a failed action as a message, and Couch out of reach as one quiet line in the header | UI (problem placement, copy.ts wording) — Track 2 |
| `e5f4ea9f` | Say where Stop stopped and when it waits in Continue by Core's rule, and describe the player's side | UI — Track 2 |
| `14c34d55` | Show Player side as a segmented choice in This device's General, as its other choices are | UI — Track 2 |
| `25f3866d` | Let a radio show's styles and host in the side player search Couch, as they do in the full player | UI (side player; radio.ts un-export) |
| `211f9d9f` | Light the room a little from Continue's lead while nothing plays | UI — Track 2 |
| `90d420f1` | Light the lamp in a slightly more vivid version of the picture's colour, as the prototype's lamps glow | UI — Track 2 |
| `7800037a` | Show the full player's and the dock's picture through Core, so a phone refused the host's picture still sees it | UI — Track 2 |
| `5888d12b` | Light the Mixer in its playback's colours, as a lit panel like the side player | UI — Track 2 |
| `aa9363d9` | Show a station's On air now and its notes under the full player's title, as the side player does | UI — Track 2 |
| `974ea7ba` | Say Couch is out of reach only in the header, not again on Radio, Live TV and Saved | UI — Track 2 |
| `3bee1f7c` | Say Couldn't refresh beside a Home shelf that keeps its last list after a refresh fails | UI — Track 2 |
| `008a6f9c` | Ask a failing followed section's source again every minute, so it shows again once the source answers | FEATURE-small: followed sections (Q2) |
| `2fc6c548` | Show what Couch plays in the system's Now Playing and give the tray Couch's status, sharing and updates | MIXED → PR 5 (media-session.ts, native-media.md) + PR 6 (tray: app/tray.ts, main, preload, app-bridge, tray-status.ts, devices route ?pair, share.ts sharedWhat); story line needs OK |
| `11595e7d` | Light the Mixer with the room's own light, so its tests no longer load the station guide | UI — Track 2 |
| `b747794c` | Let the computer sleep while a desktop window only controls what plays elsewhere | FIX → PR 5 |
| `ba002f78` | Let go of Now Playing when Couch disconnects | FIX → PR 5 |
| `ccf14502` | Keep the tray's sharing line short enough for the app to show it | FEATURE → PR 6 (tray) |
| `5fe4f1d5` | Open a RaiPlay section's list as a list, not as another room | FEATURE: rooms — Track 2 |
| `c45e26b3` | Add to Home follows the list you chose: a section offers its own lists, and a list or an A to Z follows itself | FEATURE-small: followed sections + rooms (Q2) |
| `46f32558` | On the TV a room starts on its first door or letter that holds something, Back returns to the door it came from, and a held OK on a shelf's heading opens its menu | UI — Track 2 |
| `88bed2b1` | Keep a source's search token on all its pages, and clear a search narrowed to it back to its room | UI — Track 2 |
| `5ccbac2f` | Find a station by part of its name in a Radio search, and name only the sources Music searches on its door | MIXED → PR 3 (search.ts); HomeSources door caption is UI |
| `2e100a4d` | Leave Now Playing to the player when it plays the sound itself | FIX → PR 5 |
| `8f1c0a18` | Name the station or channel as the artist when its programme names none | FIX → PR 5 |
| `054c8527` | A RaiPlay room that fails or lists nothing says so, with Try again, instead of loading forever | FEATURE: rooms — Track 2 |
| `4c89dfd7` | Bring back Play on beside a pasted list's Play all | UI — Track 2 |
| `4396e0b3` | Make the player the place of a share, with a header pill, a simpler Share panel and Shared sources as rows | UI (share pill; live-input names copy) |
| `14c55bc2` | Draw a Twitch category and a RaiPlay programme as rooms: the category's art, viewers and who is on now as a grid, the programme's first lists as shelves, Add to Home beside their verbs, an A to Z named without its section and ending with 0-9, and a smaller lead so the first shelf shows | FEATURE: rooms — Track 2 |
| `2ca1fa4e` | Answer RaiPlay's front room without waiting on every section's page for its doors' words | FEATURE: rooms — Track 2 |
| `d754d5f1` | Draw Home's Browse line as its doors alone, all as wide as each other with their titles on one line and their words in two, its menu at the end on the title line, and a focused door's words readable | UI — Track 2 |
| `dcb48efd` | Keep a failing shelf's Try again in place while it asks again, announce failed receivers, and say failed actions as messages with Core's own sentence | UI — coreSentence is a refactor; toasts.failed on main already shows Core's sentence |
| `3fb39152` | Let every message and problem line be dismissed the same way, with one Dismiss, Escape or Back | UI — Track 2 |
| `1e21ed1e` | Size the side player to what it holds, and make the player's transport one size of wordless icons | UI — Track 2 |
| `e2a6a0d7` | Fit the Couch's name beside the side player, keep Player side off phones, and keep TV focus and Undo of Stop where you were | UI — Track 2 |
| `ea0a32ae` | Give every item's menu the same groups in one order, with Copy link, Remove from Continue and Mark as watched, and keep a Stage to its main verb, Save and its menu | UI/FEATURE: unified menus, Copy link, Mark as watched — Track 2 |
| `d873fa13` | Give what plays one menu beside the gear, with From start, Save, Add to Home and Details, in place of the Add to Home chip and the gear's Details | UI — Track 2 |
| `66436472` | Give Up next, Home's sections and a room one menu each, in groups, with Save as list, Autoplay and Add to Home in them instead of beside them | UI — Track 2 |
| `1eb1360e` | Set Forget apart in a device's menu, and give Share's listeners the same row menu as every other row | UI — Track 2 |
| `9cfd7d15` | Keep a list's page to Play with where it plays and one menu, with Queue, Update from Up next and Delete list in it | UI — Track 2 |
| `31750873` | Keep one Stop for a share, in its pill, and show an input's level, Live audio's plate and Leave closing the player | UI/FEATURE (input level meter, meterId) |
| `9ca192e1` | Show the share again from its pill after something else plays here, and name test sources without the middle dot | UI — Track 2 |
| `21a99016` | Offer Mark as watched only for a series' episode, not for music or a playlist's item | UI — Track 2 |
| `67f6a068` | Copy and share only a known source's public page, never a stream, a signed link or Couch's own address | FEATURE (Copy link only exists in #1011's menus) — Track 2; publicPageUrl is the boundary to keep when Copy link ships |
| `990a17ad` | Give Home's Up next the same Save as list…, Clear Up next and Autoplay as the player's Up next | UI — Track 2 |
| `4d9c3d0f` | Leave a TV's Up next row one focus stop, its held OK opening the menu, as other rows do | UI — Track 2 |
| `888ff6a3` | Keep every menu to nine rows in one order, with a shared source's long device list in its own panel, and open it with Shift+F10 | UI — Track 2 |
| `3f0a84d8` | Offer From start only to a viewer who may seek what plays, as the timeline does | UI — Track 2 |
| `191dd7d7` | Hold Play on… in a Stage's menu as well as its pill, with where it belongs in Search's top result and a room's lead | UI — Track 2 |
| `40efe533` | Put what plays' menu back at the top right of the full player, beside Identify song, out of the bottom bar | UI — Track 2 |
| `117ebdd0` | Open a menu row's own panel from what opened the menu, so the next one can share it | UI — Track 2 |
| `e1f05811` | Show a pasted link as Search's top result, with Open as direct media and its quality in its menu, and a pasted list's Play all with where it plays and one menu | UI — Track 2 |
| `bbb20fc8` | Rank a counted Queue all as Queue all in a menu's order | UI — Track 2 |
| `dead0159` | Leave Live audio from Home's Shared sources, with the player's Left message and Join | UI (leave from Home's Shared sources) |
| `ad4d2136` | Open the full share's panels just above their buttons | UI — Track 2 |
| `3c9eda64` | Read a native input's level once, only while its level shows | UI — Track 2 |
| `c6e46a27` | Keep a pasted page Couch only opens, such as Mixcloud's playlists, to Open, without Open as direct media | UI — Track 2 |
| `f38c9b99` | Keep Add to Home in a page's and a room's "…", not as a button in their headers | UI — Track 2 |
| `873c9882` | Keep the Browse line's "…" at its end while its doors scroll | UI — Track 2 |
| `8ed2062f` | Keep Home's page as wide as the screen now the Browse line's doors scroll on their own | UI — Track 2 |
| `c2306aeb` | Set the Browse line's "…" apart from the doors that scroll under it | UI — Track 2 |
| `ffd02135` | Keep a room's "…" on its title's line on a phone | UI — Track 2 |
| `48efaf9d` | Leave the full player for the share when its pill is pressed there | UI — Track 2 |
| `6018c2be` | Shorten the share's pill wherever its long label doesn't fit | UI — Track 2 |
| `0876955f` | Choose where a waiting share plays in Where it plays again, picture and sound apart, nothing starting until chosen | UI — Track 2 |
| `bfed33cd` | Keep focus in the full share, and return it to what opened it | UI — Track 2 |
| `7525fed8` | Share again after Live opens on its kind, still Live | UI — Track 2 |
| `97501035` | Keep Share again's panel open where the header hides Share | UI — Track 2 |
| `dcd4ab74` | Hide an empty Up next while a shared source plays | UI — Track 2 |
| `c354725f` | Name AirPlay's shared source as Home shows it | UI (AirPlay name copy) |
| `cad6275f` | Move the share player's audience and settings controls into their own files | UI — Track 2 |
| `7e79de75` | Test that a listener leaves Live audio by its Playback's id | UI — Track 2 |
| `0ef5470e` | Let a remote reach the Browse line's "…" after its last door | UI — Track 2 |
| `6a6cdaa6` | Size the share player to what it holds, as the side player is | UI — Track 2 |
| `3ab35eb0` | Let Undo give a Playback back the devices a change took, a waiting one too | FEATURE: Undo restoreOutputs — Track 2 |
| `2ea207ac` | Name a Twitch stream's channel as Now Playing's artist, and what it streams as its title | MIXED → PR 5 (media-session.ts); MixerRows.tsx deletion is #1011 cleanup |
| `d358ab0e` | Keep where it plays in the player's desk, play on a place with Undo, and give a share the same desk | UI — Track 2 |
| `9342c694` | Say in the stories and the design doc how the desk, Play on's places and the share's desk work | UI — Track 2 |
| `29d05150` | Let Undo of Play on resume what it paused without opening the full player, and keep the desk's least rows in sight | FEATURE: Undo — Track 2 |
| `ca4f4a95` | Open a shared source's devices again from its menu's Play on… | UI — Track 2 |
| `da8cc56f` | Let Undo put back only what its change did, all at once, and refuse once another controller moved a device it took | FEATURE: Undo restoreOutputs — Track 2 |
| `0162ad39` | Offer Play on's Undo once Core took the play, however long its item takes | FEATURE: Undo — Track 2 |
| `63878c48` | Find a device in the phone's desk and the full player's list too, and say No devices match only when nothing does | UI — Track 2 |
| `c6037e05` | Keep the focus in Choose where it plays, and give it back to the desk's handle or the dock's control as a list or sheet closes | UI — Track 2 |
| `7395fadc` | Offer the groups in a share's desk while it waits and while it plays, and list its receivers in each of its playbacks | UI — Track 2 |
| `9a275f5b` | Show a phone the selected Live source in its dock with Join before it joins | UI — Track 2 |
| `644a4bbf` | Throw the side player's picture on the wall behind it again, and let a share's plate step beside its title when its desk opens | UI — Track 2 |
| `dc36cb42` | Refuse an Undo that would hold a publisher again once it stops sharing with the one who moved it | FEATURE: Undo — Track 2 |
| `c3c56388` | Offer Undo when a share that waits plays on a group, as Apply does | UI — Track 2 |
| `00ae5595` | Wait for Play on from a radio tile, Saved and Live TV to finish, so its Undo shows on a slow play | UI — Track 2 |
| `42729acb` | Wait for Play on from Home's played, Continue and saved items to finish, so its Undo shows on a slow play | UI — Track 2 |
| `6bdc3efc` | Bring an item Play on replaced back paused on Undo, when it was paused | FEATURE: Undo playPaused (session.ts) — Track 2 |

### Round 2: bba8e61e..fix/ux-follow-up-issues (101, incl. the 4 local-only commits)

| Commit | Subject | Class |
|---|---|---|
| `ba29f26b` | Link RaiPlay episodes found by search to their programme, and keep the sharing pill whole beside the side player | MIXED → PR 12 (raiplay.ts programmeLink + test); sharing pill / live-inputs.md are UI |
| `2c00291b` | Let the device that shares see who receives its share, privately too | FIX → PR 11 (applies; test fails on reverted main) |
| `39d96e11` | Count groups that partly play, give Move here its real reason, and walk Play on's places with keys | FEATURE: groups/Play on — Track 2 |
| `2ceae64b` | Keep what plays out of Continue, menus to their rules and Home's sections in proportion | MIXED → PR 12 (raiplay.ts subtitle and set-name hunks + media-hierarchy test); enqueueProvider duration (hub/validation/protocol), archives.ts, publicPageUrl, menus, Continue UI are out |
| `c0596adb` | Tell same-named devices apart, play shares only where their channels can, and give the publisher its own Play back after Live | MIXED: hub 'publisher's Play back after Live' is undone by 195899b7; paired/twin names are desk UI — leave |
| `43a43f44` | Open a Home section's menu from its heading, and show what a programme and its lists hold | UI — Track 2 |
| `1ff07120` | End the stopped sharing and removed listener notices with a full stop | FIX (copy) → PR 10 |
| `4678a345` | Show the share's receivers, Live listeners and input level everywhere the share shows, and keep the share in the player | UI (share everywhere) |
| `eeef1389` | Make the side player a column on the room that measures itself again, and let radio and live streams pause | MIXED → PR 13 (PlaybackTransport `pausable`, renderer.ts, mpv.ts, playback-status test); `hasNext` hunk, hub durationOf, rest UI |
| `f10610c5` | Let the phone's next door show and never trim a menu's list rows | UI — Track 2 |
| `9cddf8ef` | Keep the Playback in view in a short strip, and keep the remote's Right from reaching tiles behind the side player | UI — Track 2 |
| `158c0388` | Let a remote walk the Playback pictures to the tools beside them | UI — Track 2 |
| `df4aa6cc` | Draw a shared screen's mark where it has no picture | UI — Track 2 |
| `f4f96758` | Resume a paused station or live stream at its live edge, and say so in the docs | MIXED → PR 13 (renderer.ts, renderer-hls test, architecture.md); design.md out |
| `bd18e5d1` | Keep a remote's keys in the desk, let a short phone's Where it plays scroll whole, and name a same-named device in Play on's message | UI |
| `408480a2` | Leave why it can't play to its device's row, with Can't play at the transport's end | UI — Track 2 |
| `a92436fb` | Keep the Live listener test's sampling to its own ticks, so a slow run no longer takes extra samples | FIX (test flake) → PR 10b |
| `05cd9bc0` | Round corners softly, never into ovals: smaller radius steps, and buttons, fields and chips with words in them as soft rectangles | UI — Track 2 |
| `e714a4e1` | Let the side player's desk follow the title when nothing stands between them, show what plays says when there's no Up next, and stop a station's show line at three lines | UI — Track 2 |
| `605963ec` | Keep the desk at the column's foot and show Up next only while something is ahead, and finish the softer corners on segmented choices, icon buttons, the search field and short buttons | UI — Track 2 |
| `195899b7` | Send Play and Resume to this device until the window picks a place, keep the sharer's Play its own, and let a receiver's Stop leave the share only there | FIX but a new Core selection model written on #1011's hub (playOn outputs, ownShares, released) — Q3 |
| `2283bdf2` | Keep Continue's verbs on one line and let Play's destination truncate, widen the search palette beside the side player, offer the next episode instead of the one playing here, and drop a programme's Puntate list from names | MIXED → PR 12 (MediaContext ContentSet filter, adapted) + PR 15 (provider-progress nextEpisode, SearchOnlineResults call, test); rest UI |
| `fb036e00` | Finish the softer corners on Share's and Remote's word buttons, short labels, the desk's headings, inline links and the share view's picture | UI — Track 2 |
| `721fd298` | Fit the player to short windows, larger text and same-name devices: Up next under a station's notes, Find that takes the typing, details and open lists that scroll into view with soft edges, a full player top line that stays on screen, and Back that returns from Play on | UI |
| `8460d026` | Fade the Playback pictures' line at whichever end runs out of sight | UI — Track 2 |
| `d62fddd1` | Give Couch one set of controls: a quiet filled button and field, a larger switch and a calmer segmented choice | UI — Track 2 |
| `15d12097` | Keep Play on this device after visiting Remote: Remote's TV takes only Remote's own requests, and a page kept for Back lets go of Couch | FIX, needs 195899b7's model: a hand redo on main fails its own test — Q3 (client pagehide hunk alone is portable) |
| `a4a524cf` | Make Settings and Saved calmer: scope only on phones, Name saves itself, a reason when pairing can't start, a real row for the host's sharing, and Saved's empty sections with a mark and a quiet Search | UI — Track 2 |
| `d02fa076` | Calm Where it plays and Remote: count only devices it could play on, no level bars by names, soft Sound and Picture keys and group chips, no hairlines, Not responding for a device that never joins, and Remote without boxed keys or an idle transport | UI |
| `2d3a5170` | Calm the side player: Playbacks as tabs without locked plates, Identify song in words with the station's notes, a picture that shrinks to fit, and a dock without Stop | UI — Track 2 |
| `b450e0f0` | Show the share panel's audio inputs as plain rows, give Saved the same rail as Settings, and describe Couch's one control per kind | UI — Track 2 |
| `96fa5dbc` | Let the side player's picture give way before a station's notes and the desk's rows, and measure it whole again as the desk settles | UI — Track 2 |
| `bff90b69` | Say each thing once in Play on, Choose where it plays, the group editor and Remote: a group's note only when part of it can't play, no second Cancel beside the ×, a caption instead of a hairline, and a station's name once | UI — Track 2 |
| `fabb7186` | Keep the player's show off the pages beside it: the full player's title no longer opens Details, and a station's page leads with the station while it plays | UI — Track 2 |
| `eba37779` | Draw the Browse doors on Home and in rooms without hairlines, and say a room list failed as every shelf does | UI — Track 2 |
| `6719907a` | Keep Home's foot to Add a section, set the Radio shelf in squares, and drop status words from station captions | UI — Track 2 |
| `f60d983d` | Give the focus back after Back without the white block when the opener was pressed with a pointer | UI (focus ring after Back) |
| `475747fa` | Show Up next's pictures whole, a station's logo inside its frame | UI — Track 2 |
| `b49b9783` | Show what's playing as its state on its own page, and stop a film's page repeating its title | UI — Track 2 |
| `e73dc077` | Let Search's results lead with their kinds instead of repeating the query, keep whole station pictures and the field's icons | UI — Track 2 |
| `7d5ffb67` | Say in docs/design.md how the side player shares its room, its Playback tabs and the dock | UI — Track 2 |
| `43defe2e` | Say what Add to Home does in one line, and stop a followed section's note repeating its name | UI — Track 2 |
| `ecacccb9` | Show a door's whole description on hover, and keep one level on Search's top result while it plays | UI — Track 2 |
| `78f55bc7` | Keep a focused text field dark with a soft edge outside the TV, and the header search one surface under the pointer | UI — Track 2 |
| `9ac2db05` | Keep the phone's Where it plays sheet's handle and Close in place while its devices scroll | UI — Track 2 |
| `6c41fb42` | Tell twin devices apart in Settings and say only what sets a device apart, without rules between rows | UI — Track 2 |
| `537e73d4` | Fit the whole Remote in a phone or a short window, keep a long title to its width, and show Up next only while something plays | UI — Track 2 |
| `ccb91557` | Show the whole picture in Choose where it plays | UI — Track 2 |
| `9b52a314` | Keep a device's Not responding when Where it plays folds, closes or opens again | UI (desk's Not responding) |
| `ef250f75` | Show a video's picture on a device that joined a station with its Sound key | FIX → PR 17 (applies cleanly, test passes) |
| `2760dc52` | Keep an item's menu open when the window narrows to a phone with a link row, and space a phone menu's groups without lines | UI — Track 2 |
| `efa95115` | Make Enter in Search open the results, playing a suggestion only once chosen, and give the palette's foot and loading row solid ground | UI — Track 2 |
| `0a21084f` | Fade door lines where they are cut, keep Browse's menu at the phone line's edge, and break Films and series between names | UI — Track 2 |
| `37bd628d` | Keep the Radio shelf's order when Home comes back after playing a station | UI (Home redesign's kept order) |
| `c1952c27` | Keep a video's place for Continue when it plays on after an error | FIX → PR 9 (applies; test fails on reverted main) |
| `e5239cb2` | Show what to share as one segmented control and drop the Share panel's Cancel beside its close | UI — Track 2 |
| `1f1264fd` | Keep each device's menu on its name's line in Settings at phone width | UI — Track 2 |
| `5a718945` | Say once why a video can't play, show its own cover where its host's picture is gone, and drop Through Couch from this device's row | MIXED: artwork.ts 404 'Missing' not needed by PR 16's fallback; rest UI — leave |
| `dfd1afdc` | Say a station's next show with Next and its days in English | UI — Track 2 |
| `b15b3ca3` | Calm the player: picture lined up with its title, Up next in whole rows, one order for a station's notes, Escape folds the capsule's desk, and no page line under the phone dock | UI — Track 2 |
| `a076882e` | Load Host Grotesk as Couch's one typeface in place of Mona Sans and Inter Tight | UI (font) |
| `03e0e064` | Read one flat tone from what plays instead of the room's two lamps | UI (tone) |
| `1027acd6` | Draw Couch in the quiet system: black page, one ink, no bold, soft squares, opaque surfaces and the player on its tone | UI — Track 2 |
| `c4a7686c` | Describe the quiet system in the design doc | UI — Track 2 |
| `41905407` | Set the side player, its desk and the capsule on a flush tone plane with ruled rows | UI — Track 2 |
| `cce37a1e` | Fill the full player with its tone: picture left, one display title, the station's notes under a hairline | UI — Track 2 |
| `23c3045c` | Draw Settings and Saved as ruled lists beside a side list marked by a rule, with plain empty states | UI — Track 2 |
| `51309404` | Set an item's Stage top-aligned beside its whole picture, with Play then where it plays in words | UI — Track 2 |
| `63fb968c` | Draw Search's scopes as words with a rule, its palette's rows with a thumbnail and a length, and its top result on a Stage | UI — Track 2 |
| `eb76308c` | Title rooms at page size, with their views and filters as words | UI — Track 2 |
| `e32c83ad` | Set Choose where it plays as a tone plane in the player's column, with the desk's rows and keys | UI — Track 2 |
| `4deb650e` | Draw Remote's OK as an ink square in its hairline ring, and list TVs with commas | UI — Track 2 |
| `c8123eb3` | Set Share's what to share in one hairline segmented box with ruled rows, and give fields on floating panels a visible ground | UI — Track 2 |
| `0dad1c18` | Stand the side share on a flush tone plane and give the full share the full player's back control and ruled desk | UI — Track 2 |
| `5a4a47c2` | Quiet the confirmations, messages, pairing and updates: no red but a problem's icon, plain pairing codes and addresses, and thin onboarding steps | UI — Track 2 |
| `8244f515` | Describe the side player's plane, capsule, dock and full player in the design doc | UI — Track 2 |
| `b1dfd3c0` | Draw Home in the quiet system: the Browse line as names, shelves as strips of whole pictures at one height, Continue as a strip | UI — Track 2 |
| `c25a0e4e` | Describe strips, doors and the tile's ring without a lift in the design doc | UI — Track 2 |
| `31b1fef5` | Describe the Stage, side lists and Search's scopes in the design doc | UI — Track 2 |
| `70ea376a` | Let the page catch the player's tone from the top, with the last tone kept after Stop | UI — Track 2 |
| `7b6468b3` | Give pictures and controls one corner, small things a smaller one, and what floats a larger one | UI — Track 2 |
| `2dd5c564` | Turn pale warm pictures into a warm grey tone instead of brown | UI (tone) |
| `b3bfec68` | Show Up next's pictures in their own shape at one height | UI — Track 2 |
| `72949ee0` | Say a radio or guide source's problem in ink beside the red icon, and keep Delete group out of red | UI — Track 2 |
| `784c71a9` | Set Continue's Replaces note on its heading's baseline and give Up next's board the strip's progress line | UI — Track 2 |
| `249b08c0` | Drop On air now: a station that simply plays says nothing beside its picture and level | UI — Track 2 |
| `5e57ba60` | Let tile names wrap, stand logos on a plate by their lightness, and keep Search's playing match compact | UI |
| `bf2c29a3` | Fade a room's cut doors over the gutter, say Next before a station's next show, and drop Add a section's Close | UI — Track 2 |
| `1fbd3332` | Keep a tile's column at its minimum width, a shelf at its start when its lead returns, and the plays-from note last; say so in the design doc | UI — Track 2 |
| `cd6deef2` | Hang the side player's picture from its tools and raise one Where it plays sheet on the tone from the dock and the full player | UI — Track 2 |
| `a2adcc34` | Show a playing picture at once where the page has it, and keep its frame while it loads | UI |
| `5fbd3446` | Keep Find a device and the pairing code's slot dark while typing, inverting only on the TV | UI — Track 2 |
| `a6e98693` | Fill a desk row whole under the pointer, keep its name still under Move here, and say Paused for another paused Playback | UI |
| `05a2a86c` | Promise Continue after Stop only when no other Playback still holds it | NONE on main: corrects #1011's 'It's in Continue' Stop text, which main doesn't have |
| `11669d57` | Set the phone's unchosen tabs in quiet ink and wrap long device names in Settings | UI — Track 2 |
| `773a7af4` | Scroll the phone's player as one page, keep a station's notes in one quiet order, join source and channel with a comma, and float the video player's panels opaque | UI — Track 2 |
| `9be7c0f1` | Let Continue's Replaces note shrink and cut on a narrow phone | UI — Track 2 |
| `2bd15faa` | Drop RaiPlay's season label from every episode's caption and name a season's Puntate by the season alone | FIX → PR 12 |
| `8b5c2ade` | Read a picture through Core when its host refuses the browser, so RaiPlay's show on phones | FIX → PR 16 (artwork-light readPicture on main's `picture`, MediaArtwork fallback by hand) |
| `ab23d274` | Say In Diretta for RaiPlay's channels and Live channels for Twitch's, instead of On now | NONE: renames #1011's own 'On now'; main never said it |
| `e64e4384` | Widen the header search to its palette while typing beside the side player, so a pasted link shows whole | UI (side player only) |
