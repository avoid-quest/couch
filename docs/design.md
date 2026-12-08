# Design

Couch is one app on three kinds of screen: the TV (a remote), a desktop window
(mouse and keyboard) and phones (touch). It is a black screen with pictures on
it, set in one calm typeface. **The only colour in the interface is the place
where something plays**: the player takes one flat, deep tone from its picture
and holds it as a plane, edge to edge, and the page catches it from the top.
Black, ink, picture, one tone: the plane holds it, the page catches it. No blur,
no glow; on a TV the black disappears and the picture lights the real room. **One layout**: the TV's layout is Couch's layout everywhere, one
component tree. Screens differ only where input demands it, through the `tv:`
and `touch:` variants and, where keys or focus differ, a `tvPresentation`
branch. Phones keep a bottom tab bar for thumb reach.

## Principles

- **Use shadcn components** (`src/client/components/ui`, owned by Couch). Check
  the [catalog](https://ui.shadcn.com/docs/components) before building anything
  custom.
- **Flat planes, hard edges.** Pages, rows, tiles and menus have no Cards or
  bordered panels: open typography, whitespace and divided rows. A tile is a
  picture and a caption. The side player, the dock and the full player are
  planes flush to the window; only what truly floats (a menu, the palette, a
  dialog, the capsule, a toast) has a corner and a shadow. Nothing is
  see-through.
- **Hierarchy by size and position, never by weight.** There is no bold. Titles
  are large and regular, names medium, reading text regular. Quiet ink is for
  what you read second, not for most of the page.
- **Show only what people need.** No filler copy, no headers or labels that
  repeat the screen, nothing said twice (Now playing holds the transport, so
  nothing else repeats it while something plays).
- **Show the whole picture.** Artwork keeps its true shape, never cropped into a
  band or used as a backdrop. A shelf is a strip: every picture on it stands at
  one height (`--strip`, 9.5rem, 8.5rem on a phone; posters half as tall again)
  and is as wide as its own proportions, never wider than the strip's window
  (a wider one comes down whole); a channel's circle stands no taller than
  the strip. A logo sits on a square plate with a 14% margin, picked by its
  lightness (`useLogoPlate`): a light logo on Raise, a dark one on ink, one
  with its own ground on black, never a grey (an SVG logo, which Core doesn't
  read, stands on ink). A tile's name takes up to two lines, the "…" on the
  last, and has at least a square's width under a narrow picture. A missing
  picture is its title (or first letter) on Raise, never a colour of its own.
- **Real content only.** Browse pages show what a source returns; Couch picks
  nothing.
- **One primary target per item, one menu.** Pressing a row or tile does its main
  verb; its other verbs live in its one menu (`useItemMenu` / `ItemMenu`,
  opened by "…", right-click, long press, the menu key or OK held on a TV).
- **Enter searches.** In Search, Enter on what was typed opens its results; a
  suggestion plays or opens only once the keys, the pointer or the TV's focus
  chose it (the palette's foot says what Enter does). A pasted link does its
  own first verb (Play, Play all or Open).
- **Undo, not confirm**, for shared actions; destructive admin actions confirm in
  an AlertDialog, whose verb (Forget, Remove) is a quiet button beside Cancel:
  nothing red, nothing inviting.
- **Disabled keeps its place**: half ink (`disabled:opacity-50`), nothing moves.
- **One solid button per screen**: the primary verb is ink; every other control
  is words, an icon or a hairline (Controls, below). A disabled control says
  why on its row.

## Colour, surfaces and stage

- **Colour** (`:root` in `index.css`): black, ink, the picture, one tone. If a
  fourth thing wants colour it doesn't get it, danger's red excepted.

  | Name | Token | Value | Use |
  | --- | --- | --- | --- |
  | Night | `background` | `#000` | The page, the header, the phone's tabs, the video player |
  | Ink | `foreground`, `primary` | `#f4f3ef` | Text, the primary verb, a slider's range, focus (`ring`) |
  | Quiet | `muted-foreground` | ink at 64% | What you read second, an unchosen tab, a resting icon button |
  | Faint | `subtle-foreground` | ink at 40% | What only labels: a placeholder, a key that is off, a list's sub-heading |
  | Line | `border` | ink at 12% | Hairlines between rows |
  | Edge | `input` | ink at 28% | An outlined control, a field while typing |
  | Fill, Fill 2 | `secondary` / `accent`, `fill-hover` | ink at 8%, 15% | Under a pointer; a key that is on, the chosen segment |
  | Raise | `popover`, `muted` | `#141413` | What opens over the page |
  | Danger | `destructive` | `#ff6257` | A problem's icon, nothing else |
  | Tone | `tone` | from the picture | The player's plane |
  | Wash | `--wash` | the tone at 80% or 60% | The header and the top of the page |

  Quiet, Faint, Line and Fill are ink with alpha, so they read the same on
  black and on any tone.
- **Tone** (`artwork-light.ts`, `useShellLight` in `AmbientLight.tsx`): the
  player's one colour. Core reads a 16×16 copy of what plays' picture (via
  `/api/artwork`); its dominant hue becomes OKLCH lightness 0.255 with at most
  0.045 chroma (orange to yellow turns to mud: a pale or dull one, sand or
  skin, is a warm grey, a vivid one half the chroma at most), so ink
  keeps 7:1 and quiet ink AA on every tone. A grey or unreadable picture gives
  `#1c1c1b`. The shell sets `--tone` while something plays, paused too, and
  the player's surfaces paint it with `bg-tone`: the side player, the capsule,
  the dock, the full player for audio, the Where it plays sheet (portals read
  it from `PlayerTone`). It eases over 400 ms when what plays changes. No tile
  or Stage takes colour from artwork.
- **Wash** (`.wash` in `index.css`, `useShellLight` in `AmbientLight.tsx`): the
  page catches the tone from its top and lets it go to black. One colour, one
  direction, one layer, fixed to the window under every page from the header's
  foot down `min(30rem, 50svh)` (`42svh` on a phone), eased in seven stops; the
  header is its flat, opaque top. Playing or loading it keeps 80% of the tone
  (`data-wash="lit"`), paused 60% (`low`), so play and pause read from the sofa.
  After Stop the page keeps the last tone at 60%, the afterglow (`--wash-tone`,
  remembered in this browser), while `--tone` goes back to neutral; a device
  where nothing has played is black. The wash never paints on the plane or on
  what floats, and the shell and pages paint no ground of their own, or they
  would hide it (a sticky row under the header paints `bg-(--wash)`).
- **Now playing** (`NowPlaying.tsx`, `.now-playing`): while something plays it
  stands at one side of every screen on desktops and the TV, a plane of its
  tone the window's height (23rem) that the page steps beside, flush to the
  window's edge: the right unless This
  device → **Player side** says the left (`player-side.ts`). On the plane stand
  its tools, the picture, the title and Up next (a station's notes, their next
  show and **Identify song** in words on one line), and at its foot the
  **desk** (`Desk.tsx`, `.desk`) as ruled rows on the same plane: where it
  plays, Volume on its own row, the timeline between its two times and the
  transport. The picture is whole at the column's width and
  gives way, smaller and lined up with its title, before Up next or the desk's
  rows are cut, then steps beside its title, as it does whenever the list is
  open; Up next shows only whole rows, its heading always. What plays hangs from the tools, its title up to three
  lines; spare room stands in one place, over the desk's hairline. The tools' line starts with every Playback this window can open as its
  picture, while more than one plays: tabs, the one in view ringed in ink, the others at half strength; a
  private one is said by its device's row in Where it plays. The page's inset at each
  edge is `--content-inset-left` and `--content-inset-right` (0 without a side
  player), which messages keep clear of; its panels open toward the page.
  Its picture and title open the full player
  ("Open player" on hover and focus); **Minimise player** (a chevron) folds it
  to a capsule in that side's bottom corner, for this window only: what plays
  and "its source, on this device", then Play/Pause, Stop and Where it plays,
  which raises the desk from it; pressing what plays shows the side player
  again. A phone keeps it as a dock, a tone bar joined to its tabs, which opens
  the full player, with Play/Pause and Where it plays, which raises the whole
  desk as a Sheet (Next and Stop at its foot); the full player's Where it plays raises the same Sheet. The full player fills the
  window with the tone for audio (the picture at the left, the title beside
  it), and is black for video. Where it plays has one icon
  everywhere: a screen and a speaker.
  Play/Pause, Next and Stop are icons of one size from its bottom-left corner at
  every size, the full player's too. Where it plays never floats: its list opens
  and folds in place in the desk; Play on is a short list of places from its
  control, and Choose where it plays takes the player's column as a plane of
  its own.
- **Elevation**: two levels. **On the page** nothing has a shadow or a border.
  **Floating** (popovers, menus, the palette, dialogs, sheets, the capsule, a
  toast) is opaque Raise (the capsule its tone) with the `shadow-float` token:
  a 1px Line edge and one shadow, `0 1rem 2.5rem rgb(0 0 0 / 60%)`. Nothing is
  see-through and nothing blurs, except the plain black gradients behind a
  video's controls. A toast is ink, the one light surface, its action a small
  black button.
- **Stage** (`components/Stage.tsx`): opens every Details page
  (`DetailHeader`) and Search's top result. The trail runs over it; the title,
  its meta line and its verbs stand at the left (Play, then where it plays in
  words, Save and "…"), the picture whole at the right, its top level with the
  title's, with its corner and no shadow, or as a **mark** (a logo on nothing)
  without a corner. A phone stacks the picture over the copy, Play and where
  it plays on the first line of verbs. While Search's top result is what the
  side player already shows, it is a compact entry instead: a small picture,
  its name and meta line, then its state, Details, Save and "…".
- **Side lists** (Settings' pages, Saved's sections): words on a hairline rule
  at their left; the chosen one is ink, at 500, on a 2px ink rule. No fill and
  no icons. Settings' rows are ruled, each a label at 500 over a quiet `meta`
  line with its control at the right.

## Tokens

Tokens live in `:root` in `src/client/index.css` (one dark theme). Use the
Tailwind names, never hex values in components. Couch's scales are in the
`@theme` block "Couch's scales", and `cn` (`lib/utils.ts`) knows them.

| Scale | Steps |
| --- | --- |
| Radius | three steps, and the page has one corner. `rounded-md` (0.5rem) for everything on the page or the plane: pictures (tiles, artwork, the Stage, the player's picture), controls with words or an icon, fields, rows you press, a box on the plane, a tooltip. `rounded-sm` (0.25rem) for a small thing (under 3.5rem tall: a thumbnail in a row, a key hint, a checkbox, a label on a picture) or a thing inside another (a segment in its box, a button inside a field or a toast). `rounded-lg` (0.75rem) for what floats (menus, popovers, the palette, dialogs, a toast, the capsule, a sheet's top corners). A thing inside a rounded thing is one step below it. Planes are square. Only lines and what rides them (a slider's track and thumb, a switch, a progress line, a scrollbar), round channel art and a status dot are round; an icon button is a soft square, never a circle |
| Control height | `control-sm` (1.75rem), `control` (2rem), `control-lg` (2.5rem, the primary verb), `field` (2.5rem); `touch:` raises each to 44px |
| Type | `caption`, `meta`, `body`, `title`, `heading`, `browse`, `page` (Type, below) |
| Spacing | `caption` (0.25rem), `stack` (0.875rem, a heading to its content), `item` (1rem, between tiles), `section` (2.5rem); the page gutter is `px-(--gutter)`. A row is 2.75rem (3rem on touch), the header 4.5rem, the side player 23rem wide |
| Shadow | `shadow-float`, for what floats only |

- **Focus inverts** the focused control to ink with black words; a focused
  picture takes a 3px ink ring, 3px off, which the TV thickens; nothing lifts. A menu's or the palette's keys' row inverts.
- **One hover language**: under a pointer quiet ink comes up to ink and a
  ground steps up one fill. Nothing tints, glows, scales or moves under a
  pointer, and the TV ignores hover.

## Controls

One of each (`components/ui`):

- **Primary button** (`default`): ink with black words, `lg` (2.5rem). One per
  screen: Play, Start sharing, Pair.
- **Quiet button** (`outline`, or `secondary`, the same): a hairline edge at
  28%, ink words, 2rem: Move here, Apply, Open, Pair a device.
- **Text button** (`ghost` with words, or `link` in a sentence): words at 500,
  quiet at rest, ink under a pointer; an optional icon, no chrome.
- **Icon button** (`ghost`, `icon*` sizes): a soft square, quiet at rest, ink
  on Fill under a pointer; `icon-lg` is 2.25rem, 2.75rem on touch.
- **Key** (Sound, Picture; `.mixer-key`): a 2rem soft square; off is a faint
  icon, on is ink on Fill 2.
- **Segmented choice** (`ChoiceGroup variant="segmented"`): a hairline box,
  the chosen segment ink on Fill 2, no check mark.
- **Switch**: off a hairline track with a quiet thumb, on an ink track with a
  black thumb.
- **Slider**: a 2px line at 22%, the range ink, a 0.75rem thumb.
- **Field** (inputs, Selects, the header's search): Fill, no edge, an Edge
  while typing. Fill is ink at 8%, so a field reads as one on black, on the wash
  and on what floats. The header's field is 22rem at its right; while
  typing beside the side player it takes its palette's width and the sections step aside.
- **Tabs and scopes** (the header's sections, a room's views, filters): words,
  the chosen one ink, the rest quiet, no mark under it; the phone's tabs an
  icon and an 11px label, the chosen one ink, the rest quiet. A filter's Select
  is a text button, its value in ink. Search's scopes can hold a kind and a
  source at once, so each chosen one also stands on a 2px ink rule, its count
  in faint.
- **Doors** (`DoorName`): Home's Browse line is the house's names at `browse`
  size, wrapping, its "…" after the last; a room's doors are the same a size
  down (`heading`), in a line that scrolls sideways and fades over the gutter
  and a name's width where it is cut. A door is its name, quiet,
  ink under a pointer, inverted on focus.
- **Links** are never underlined at rest: a source's name keeps its line's
  quiet ink and comes up to ink under a pointer (`ContentLink`). A link inside
  a sentence keeps its underline.

## Type

**Host Grotesk** (`@fontsource-variable/host-grotesk`) sets everything:
`font-sans` (`font-display` and `font-heading` are aliases of it). Three
weights only: 400 for reading text and every large title, 500 for names,
controls and headings, nothing heavier (`b` and `strong` are 500 too). Figures
are proportional; `tabular-nums` only where they are read as figures: times,
counts, Volume. `html` font size is `clamp(16px, 1.25vw, 24px)`, so rem sizes
scale every screen alike.

| Role | Size / line | Weight | Where |
| --- | --- | --- | --- |
| `caption` | 0.75 / 1rem | 400 | A list's sub-heading, a key hint, the palette's foot |
| `meta` | 0.8125 / 1.125rem | 400 | Second lines, times, counts |
| `body` | 0.9375 / 1.3125rem | 400, names 500 | Everything read; item and device names; controls; the Couch's name |
| `title` | 1.125 / 1.5rem | 500 | What plays in a bar |
| `heading` | 1.3125 / 1.6rem, -0.01em | 500 | A shelf's heading, a Settings section, what plays in the side player |
| `browse` | 1.875 / 2.5rem, -0.025em | 400 | Home's Browse line |
| `page` | 2.25 / 2.5rem, -0.025em | 400 | A page's or a room's title |
| display | 5, 3.5, 2.75, 2.25rem, -0.035em | 400 | A Stage's title (`.display-title`), by `titleLength` |

Titles wrap whole and never condense. Text truncates only where space is truly
scarce, with the whole text on hover and focus.

## Icons

Lucide at stroke 1.5 (`LucideProvider` in `main.tsx`), 1.25rem in a control.
Play, Pause, Next and Stop are solid, one size everywhere. Volume is the
speaker with two waves, a device's Sound key the speaker with one, so the desk
never shows the same icon twice. "…" is three dots with no disc.

## Motion

Motion answers what people do and what plays; nothing performs on its own. One
easing (`ease-out`) and three durations: 150 ms for what answers a control,
200 ms for what arrives, 400 ms for the tone when what plays changes. Focus
arrives at once. No scroll entrances, staggers, scaling tiles or animated
`filter`; the only loops are loading indicators and the `Level` bars while sound
plays. New motion is `motion-safe:`; reduced motion stills everything.

## Building blocks

In `src/client/components`:

- `PageHeader`, `ContentBreadcrumb`, `SettingsRow` / `SettingsSection`
- `Stage`, `DetailHeader`, `Description`, `Onboarding`
- `Shelf`, `MediaTile`, `MediaRow` / `MediaList`, `MediaArtwork` (`artShape`:
  2:3 posters, 16:9 videos, square music and stations, round channels),
  `mediaCaption`, `metaLine`
- `ContentFilters`, `BrowsePagination`, `ContentLink`, `RowMenu`
- `PlaybackTransport`, `PlaybackTimeline` (Video.js's `TimeSlider`),
  `PlaybackThumbnail`, `VolumeButton`, `Level`
- `playbackStatus`: one status vocabulary for every playback surface

Messages: **toasts** (`src/client/toasts.ts`, a fixed set of kinds, at most one
action, never taking focus) for a failed action, Undo and unexpected outcomes;
routine actions stay quiet. A message is short, in ink, its action a small black
button inside, an Undo draining a thin bar over its time; a problem is Raise,
like everything that floats, with its icon. Every message shows in one place, centred over the content
beside the side player (`--content-inset-left`, `--content-inset-right`), at the bottom clear of the dock, tabs
or player controls (`--bottom-bar`), or at the top: each device chooses in This
device → General, and can turn off confirmations (Queued, Playing on).
**Alert** for a problem (see Problems), **Empty** for empty states, **Dialog**
for short tasks, **AlertDialog** for confirmations, **Popover** for panels over
the picture, **Sheet** for longer panels on phones.
Portalled surfaces share `z-50`; later portals cover earlier ones.

## Problems

A problem shows where it belongs, never as a banner dropping into the page:

- **One thing** (a shelf, a device's row, a setting, a panel) says so in that
  thing's own place, quietly: a shelf under its heading (`ShelfProblem`), a
  device under its name, a setting under its row. Nothing else moves. A shelf
  that keeps its last list after a refresh fails says "Couldn't refresh" beside
  its heading (`StaleNote`).
- **What you just did** (an action failed) is a message (`failed()` in
  `toasts.ts`), beside nothing else.
- **The whole app** (Couch out of reach, refusing this address, updated, its
  player unavailable, an update that failed) is one quiet line in one fixed
  place: the header's status row (`StatusLine`, `UpdateCue`), or the pairing
  page, which has no header.
- **A page that can't show at all** keeps its own space: its title, one line
  and one action (`PageProblem`, or the page's header with an Alert).

Every problem looks the same: an icon, one sentence in ink and one action
(`TryAgain` when it can retry), no box or border. Red is only the problem's
icon. An Alert announces itself (`role="alert"`, or `status` for a note), and
its action is a remote's next stop below the thing it belongs to.

### Dismissing

Every message and problem line puts away the same way: one **Dismiss** ×, the
same icon and size, last on its line (`Dismiss` in `alert.tsx` on every Alert and
`StatusLine`; sonner's own close button on every message, Undo and problems
included). A focused one also goes with Escape or the remote's Back, and a
message swipes away on touch. A dismissed problem stays mounted but hidden until
what it says changes, or until it goes and comes back (Couch reconnects, then
drops again). A line whose action is the one way on (Reload after an update, a
page that can't show) has no ×, so dismissing never hides an action you need;
plain progress ("Starting…") goes by itself.

**A control's panel opens from it.** On desktops and the TV its Popover or menu
hangs from the control and fits the screen; on phones a longer panel rises as a
Sheet from the bottom, by the dock, while short menus stay Popovers.

## Menus

A row or tile has one press and one "…"; a Stage (an item's page, Search's top
result, a room's lead) has its main verb, then where it plays as words that
open Play on (`PlayPill`), Save and its "…". Every other verb is in the menu, never a button
beside it, and never the press again.

An item's menu draws its groups in one order, space between them (never a
line, so a menu doesn't read as a table) and no group labels: **Play** (Play or Resume, From start, Play next, Queue, then Play
on…), **Keep** (Save or Remove from For later, Add {name} to Home… or Show {name}
on Home), **Go** (Details, at most two Go to {name}, nearest first), **Share**
(Copy link, or Share… on a phone, and Open in browser) and **This list** (Move up,
Move down, Mark as watched, Remove from {list}, Hide). A menu keeps to nine rows:
past that Open in browser goes, then the second Go to, then Queue beside Play
next, then the last rows before This list, whose rows are never cut. What never applies is hidden; what can't run now is disabled. A label that
opens a panel ends in "…". Copy link hands out only a known source's public page,
in its usual form: never Couch's address, a stream, a signed or private link, and
nothing for Live TV, shared sources or a link Couch has no source for. On phones a menu of more than two rows is a Sheet titled with the
item's name; the TV opens it with a held OK.

## Copy

Sentence case, short: say what happened and what to do next. A problem says
"Couldn't {verb} {thing}." then what happens next or what to do, or Core's own
sentence when it sent one; never codes, script errors or an "Error:" prefix. Parts of a line
join with commas (`metaLine`), never middle dots; how an item reaches Couch ("plays from YouTube")
comes last, after its source: "Alex Britti, 4 min, Spotify, plays from YouTube". Shared strings live in
`src/client/copy.ts`. Verbs are the same everywhere: Play, Pause, Stop, Next,
Play next, Queue, Save, Open, Resume, From start, Details, Move up, Move down,
Remove from {list} (bare Remove only where the row is in one list and has nothing
else), Hide, Copy link. Couch's own words:
Where it plays, Move here, Play on {name}, Remote, Share on network, Up next (the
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
