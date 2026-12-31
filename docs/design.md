# Design

Couch is used every day, for hours, in a dark room, half asleep. It is calm: the picture of what one looks at lights the
page and stands still, few words, much on a page, and every page made of the same few parts. **One layout** for the TV (a
remote), a desktop window (mouse and keys) and phones (touch). Screens differ only where input demands it, through the
`tv:` and `touch:` variants and, where keys or focus differ, a `tvPresentation` branch.

## Principles

- **The same parts everywhere.** A page arranges parts; it never restyles them: no class that changes a part's height,
  corner, colour or text size. If a page needs something they can't do, first try to do without. The shared components
  (`@avoid.quest/ui`) get their look from the variables in `index.css`, not from classes on each one.
- **Show only what people need.** No filler, no label that repeats the screen, nothing said twice.
- **White is for one thing**: the main button, a switch that is on, the time and the loudness. Red is only for the button
  that removes. All other colour comes from pictures.
- **Nothing wraps because it doesn't fit.** A name is cut after a line, with the whole of it on hover; a line of filters
  slides sideways.
- **Nothing moves by itself**, and nothing runs in a loop but a spinner while something loads.
- **Real content only.** Browse pages show what a source returns; Couch picks nothing.
- **One main verb per item, one menu.** Pressing a tile or a row does its main verb; its other verbs live in its one menu
  (`useItemMenu` / `ItemMenu`): "…", right-click, a long press, the menu key or OK held on a TV.
- **Undo, not confirm.** Only what Undo can't take back asks first (`Confirm`), at the button that asked, from below where
  there is no mouse. The focus starts on Cancel, and the other button says what it does.
- **Disabled keeps its place**: half ink, nothing moves.

## The numbers

They live in one place, `src/client/index.css`, in rem of `html`'s size: 16px up to 1440 wide, growing with the window,
half as large again on a TV. Use the Tailwind names, never a value. The shared components know only their own names: on
one of those write `text-xs` for `text-meta` and `text-sm` for `text-body`.

| | |
| --- | --- |
| Text | `meta` 13 (what is said beside), `body` 16 (names, controls), `heading` 22, `page` 40, `display` 76 (46 on a phone; the big picture's title). Weight 400, headings 440 (`font-semibold`). Inter Tight |
| Colour | `foreground`, `soft`, `muted-foreground`; the page's `background`; `secondary` is the fill of what one can press |
| Corner | `rounded-md` 10 for what one presses and for pictures, `rounded-xl` 14 for what floats, `rounded-sm` 6 for a small picture in a row. Nothing is a pill or a circle |
| Height | 44 for everything one presses or types into, on every screen; a row 60 |
| Distance | `stack` 8, `item` 18, `section` 38; the page's side is `px-(--gutter)` |
| Glass | `glass`: blurred, darkened enough that ink keeps 4.5:1 over white, a thin light rim. Never one in another. A TV, and who asks for less transparency, gets it plain |

**Focus** is a white edge around what has it, thicker on a TV, where it also looks like what one points at. **Pointing**
brightens a fill one step; a tile's picture is 3.5% larger inside a white edge. Only a pointer that moves is answered, never
one a page scrolls under (`scrolling.ts`).

**Motion** eases out: 150 ms for a control, 280 ms for a panel, 1.5 s for the light. Reduced motion
stills all of it.

## The parts

In `src/client/components` unless said otherwise.

- **Light** (`Light`, `light.ts`): one, behind the whole app, from a picture's 16×16 copy (`artwork-light.ts`), never
  brighter than the quietest ink can stand. A page names its picture (`usePageLight`); a tile or a row lights it while one
  points at it (`lights`); otherwise it is what plays.
- **Big picture** (`BigPicture`): the top of Home and of every item's page (`DetailHeader`, `low`). A landscape at least 900
  pixels wide spans the window and melts into the page; a smaller one, a poster, a cover or a logo stands at the right in
  its own shape. Bars inside a film's picture are cropped away. How dark the ground lies behind the words follows from the
  picture. `Lead` (`sections/home`) is Home's: the tile one points at takes the large place.
- **Tile** (`MediaTile`), an item of a **Shelf** or a **Wall** (`Shelf.tsx`): the place says how high its picture stands,
  the picture's own shape how wide.
- **Row** (`MediaRow` in a `MediaList`): a picture or a number, a name with one line, one `value` at the right edge.
- **Button** (`Button`, `ButtonLink`): white (`default`, one per screen), glass (`secondary`), and a sign or a word without
  a ground (`ghost`) for what stands on glass, in a row or beside a heading. A sign alone is `size="icon"`. `PlayButton` is
  Play as a word: it says where it plays, and "Play on…" beside it holds every other way. `SaveToggle` is Save.
- **Field**: one in the app, in the header. A page that holds a lot gives it its own search with `SearchHere`
  (`page-field.ts`): the field then says so with a tag and looks there first.
- **Strip** (`ContentFilters.tsx`): a page's filters in one line that stays under the header (`FilterChoice`,
  `FilterSelect`), then at most two things to do.
- **Pane** (`Pane`): glass over its button, or from below on a phone. Menus, questions and lists look the same by
  themselves.
- **Switch** and **Slider** are the shared ones; loudness is `RangeControl`, time is `PlaybackTimeline`.
- **Header** (`AppShell`): the Couch, the tabs, what else plays (`PlayingNowButton`), the field, Share. A phone has its tabs
  at the foot, or in the header when it is held sideways.
- **Bar** (`NowPlayingBar`): what plays, the transport, how loud, where, Up next, Options; its lower edge is the time.

What else plays in the house and what somebody shares stands right under what leads Home (`PlayingNow`); what this window
controls is the bar's, so it isn't said there. Home's rows each load by themselves and keep their height while they do
(`RowPlace`). `DevicesButton` (`sections/mixer`) says where it plays and opens the mixer. `ShareControl` (`sections/share`)
is Share, and while this device shares what goes out, how many receive it, and Stop. `LivePage` and `LiveBar`
(`sections/live`) are a Live where it is heard. `DeviceName`, `shownPlace` and `placeText` name devices and groups, so
nothing is named twice; `playbackStatus` is the one status vocabulary.

The player's own page, Settings, Saved and Search still have some arrangements of their own (`.player-*` in `index.css`,
`SettingsRow`, `BestMatch`); what is built there anew uses the parts above.

## Messages

**One line** (`src/client/toasts.ts`, drawn by `NoticeLine`) for what one can't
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
Play next, Queue, Save, Open, Continue (what was left halfway), Play from the start, Remove, Hide. Couch's own words:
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
