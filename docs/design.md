# Design

Couch is one app on three kinds of screen: the TV (a remote), a desktop window
(mouse and keyboard) and phones (touch). It is a dark living room lit by what
plays. **One layout**: the TV's layout is Couch's layout everywhere, one
component tree. Screens differ only where input demands it, through the `tv:`
and `touch:` variants and, where keys or focus differ, a `tvPresentation`
branch. Phones keep a bottom tab bar for thumb reach; held sideways, where height
is scarce, their tabs stand in the header.

## Principles

- **Use the shared components** (`@avoid.quest/ui`: buttons, fields, menus,
  dialogs, sheets). Check what the package has before building anything custom.
  Couch's look is the values it gives their variables in `index.css`, not
  classes on each one.
- **Flat.** Pages, rows, tiles and menus have no Cards or bordered panels: open
  typography, whitespace and divided rows. A tile is a picture and a caption.
  Only what floats casts a shadow: the now-playing bar, Couch's line, an object on the
  Stage, Up next over the picture.
- **Show only what people need.** No filler copy, no headers or labels that
  repeat the screen, nothing said twice (the bar holds the transport, so nothing
  else repeats it while something plays).
- **Show the whole picture.** Artwork keeps its true shape, never cropped into a
  band or used as a backdrop.
- **Real content only.** Browse pages show what a source returns; Couch picks
  nothing.
- **One primary target per item, one menu.** Pressing a row or tile does its main
  verb; its other verbs live in its one menu (`useItemMenu` / `ItemMenu`,
  opened by "…", right-click, long press, the menu key or OK held on a TV).
- **Undo, not confirm.** Only what Undo can't take back asks first (`Confirm`), at the
  button that asked, from below where there is no mouse. The focus starts on Cancel, and
  the other button says what it does.
- **Disabled keeps its place**: half ink (`disabled:opacity-50`), nothing moves.

## Room, glass and stage

- **Room** (`.room`, `artwork-light.ts`): behind a Stage and the player's Now
  playing, the room is painted with two colours read from the artwork (via
  `/api/artwork`), set dark enough that ink keeps 7:1, with a static grain.
  A pasted list's page stands in the room too, lit by the list or the focused
  item, neutral without artwork. Artwork colour is the only
  colour besides the red of a button that removes. Video keeps black bars and no artwork light.
- **Glass** (`.bar-glass`): the now-playing bar is a capsule floating over the
  page, its backdrop blurred and tinted with the artwork's tone. Besides the
  player's Up next panel, it's the one backdrop filter on a page.
- **Stage** (`components/Stage.tsx`): opens every Details page
  (`DetailHeader`), reaching under the header in its picture's room. The picture
  stands whole at the right as an **object** with a shadow, or as a **mark**
  (a logo on nothing) without one.

## Tokens

Tokens live in `:root` in `src/client/index.css` (one dark theme). Use the
Tailwind names, never hex values in components. Couch's scales are in the
`@theme` block "Couch's scales", and `cn` (`lib/utils.ts`) knows them. The shared
components don't: on one of those, write `text-(length:--text-body)` for
`text-body`.

| Scale | Steps |
| --- | --- |
| Radius | what you press or type into is a capsule (`rounded-full`; the shared ones are by themselves); tiles and menu rows `rounded-md`; surfaces opening over the page `rounded-lg` |
| Control height | `control-sm`, `control`, `control-lg`, `field`; `touch:` raises each to 44px |
| Type | `caption`, `meta`, `body`, `title`, `heading`, `page` |
| Spacing | `caption`, `stack`, `item`, `section`; the page gutter is `px-(--gutter)` |

- **Focus inverts** the focused control to white with black ink; the TV's
  highlight is the same, and a focused tile rings its picture and lifts.
- **One hover language**: a pointer brightens (ink to white, a fill one step up)
  and media glows in its own colour. Nothing tints, scales or moves under a
  pointer, and the TV ignores hover.

## Type

`html` font size is `clamp(16px, 1.25vw, 24px)`, so rem sizes scale every screen
alike.

- **Mona Sans** (`font-display`, `font-heading`) sets display titles
  (`.display-title`), page titles and section headings, always at normal width.
  `titleLength` steps a title's size down as it grows and `titleFit` sizes it so
  its longest word usually fits one line (very wide words can still break), so
  titles wrap whole instead of ellipsing.
- **Inter Tight** sets everything else; metadata is small, muted and tabular.
- Text truncates only where space is truly scarce, with the whole text on hover
  and focus.

## Motion

Motion answers what people do and what plays; nothing performs on its own. One
easing (`ease-out`) and three durations: 150 ms for what answers a control,
200 ms for what arrives, 600 ms for colour that follows what plays. Focus
arrives at once. No scroll entrances, staggers, scaling tiles or animated
`filter`; the only loops are loading indicators and the `Level` bars while sound
plays. New motion is `motion-safe:`; reduced motion stills everything.

## Building blocks

In `src/client/components`:

- `PageHeader`, `ContentBreadcrumb`, `SettingsRow` (its `problem` stands under the
  control) / `SettingsSection`
- `Stage`, `DetailHeader`, `Description`, `Onboarding`
- `Shelf`, `MediaTile`, `MediaRow` / `MediaList`, `MediaArtwork` (`artShape`:
  2:3 posters, 16:9 videos, square music and stations, round channels),
  `mediaCaption`, `metaLine`
- `ContentFilters`, `BrowsePagination`, `ContentLink`, `RowMenu`
- `PlayButton`: Play wherever it stands as a word. Its main part says where it
  plays; its arrow holds every other way (`PlayWays`, which item menus use too)
- `Lead` (`src/client/sections/home`): the first thing on Home, large and on plain
  black: its picture opens its Details, its verbs stand under its title, and what
  follows it stands beside it. Home's rows each load by themselves and keep their
  height while they do (`RowPlace`)
- `PlayingNow`: what else plays in the house and what somebody shares, a row on Home
  and small buttons in the header of every other page. What this window controls is
  the bar's, so it isn't among them
- `DevicesButton` (`src/client/sections/mixer`): where it plays, by name. Its press
  opens the mixer over the button, or from below on a phone: a switch for "plays
  here", then its picture, its sound and how loud. What is rare is a press further,
  under Sound, and behind each device's name, whose page has a row for each setting.
  While nothing plays it stands alone, only if Play goes to another device or an item
  waits for one, and says and chooses where Play goes
- `ShareControl` (`src/client/sections/share`): Share in the header, and while this
  device shares a pill in its place, above the bar on a phone: what goes out, how many
  receive it, and Stop. Both open over their button, or from below on a phone
- `LivePage` and `LiveBar` (`src/client/sections/live`): a Live where it is heard, in the
  player's and the bar's place: its title, Now playing, how listening goes, Your volume
  and Leave. While it plays only the clock's text changes: nothing on them moves or
  follows the playback clock
- `DeviceName`: a device's line in every list, and `shownPlace` and `placeText`
  (`components/place.ts`) a group's name, so nothing is named twice
- `ToolPanel`: what a tool of the bar or the player opens (Options, Up next), over its button, or from below on a phone
- `PlaybackTransport`, `PlaybackTimeline` (Video.js's `TimeSlider`),
  `PlaybackThumbnail`, `ToolVolume`, `Level`
- `playbackStatus`: one status vocabulary for every playback surface

Messages: **one line** (`src/client/toasts.ts`, drawn by `NoticeLine`) for what one can't
see, for Undo and for what failed: the picture of what it is about, what happened, its title
second and cut, one button and Close. A new one replaces the last. It stays 6 seconds, 20 for
what failed, and what waits (Tap to hear, a list that loads) stays and comes back. An Undo goes
once it can't be done any more (`stands`, `until`), not because the page looks at another device.
It never takes the focus; a remote's
Up past the top reaches its button. It is a row of the bar, above what plays. Where nothing
plays it stands alone in the bar's place, or at the top of the player and the first screens,
and above an open Dialog or Sheet; the mixer's Sheet, which covers a phone's bar, has its row. The lost connection is the same line, before
anything else: Reconnecting…, then what one can check, while the bar rests. Routine actions stay
quiet. What failed says so in its own place, in white ink with a small
sign, never red (`components/Problem.tsx`): **DidntLoad** where a row, a panel or a page
should be, with Try again, while the rest stays; **Problem** under a field that is wrong,
which keeps what was typed; **NotSaved** at the row of a setting that couldn't be saved.
All of them say an error through `errorText`, so a browser's own words, an address or a code
reach only the log. **CantPlay** is the player's: why, big, with Try again and the next
item. **Empty** for empty states, **Dialog** for short tasks, **Confirm** for a question, **Popover**
for panels over the picture, **Sheet** for longer panels on phones and the TV.
Portalled surfaces share `z-50`; later portals cover earlier ones.

## Copy

Sentence case, short: say what happened and what to do next. Parts of a line
join with commas (`metaLine`), never middle dots. Shared strings live in
`src/client/copy.ts`. Verbs are the same everywhere: Play, Pause, Stop, Next,
Play next, Queue, Save, Open, Resume, Play from the start, Remove, Hide. Couch's own words:
Devices, Playing now, Play here too, Sound here, Move here, Play on {name}, Remote, Share on network, Up next (the
list), Queue (the verb), admin. Words for people follow
[voice](product/voice.md).

## See the TV in a browser

`isTvPresentation()` (`src/client/session/presentation.ts`) is true in the TV
app's window or a tab that opts in, which scratch and development builds allow:

```sh
COUCH_TV_OVERRIDE=1 bun run build
COUCH_DATA_DIR=/tmp/couch-tv COUCH_PORT=4782 node build/core.mjs
```

Open `http://localhost:4782/?tv=1` (with `bun run dev`, `http://localhost:1420/?tv=1`).
The tab stays a TV until `?tv=0`. Check a UI change at 1920×1080 as a TV,
1440×900 on desktop and 390×844 on a phone.
