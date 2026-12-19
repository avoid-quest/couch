# UI redesign ideas: aligning with `@avoid.quest/ui`

Someone opens Couch on a TV, a laptop, and a phone in the same room and sees one
dark, calm player lit by what plays. Meanwhile `avoid.quest` and
`feed.avoid.quest` share `@avoid.quest/ui` for their tokens, controls, and audio
widgets. These notes explore how Couch could share that theme system over time
without breaking how Couch feels on a remote, a mouse, or a thumb.

Nothing here is scheduled or shipped. Couch keeps its 34 local UI components
under `src/client/components/ui/` (21 of which directly import `radix-ui`), its
single dark living-room stylesheet (`src/client/index.css`), and the layout
rules in [design](../design.md) untouched for now.

## Where Couch stands today

- **Local UI components.** `src/client/components/ui/` holds 34 shadcn/ui
  components (21 backed by `radix-ui`, plus plain wrappers such as
  `skeleton.tsx`), tuned for one tree across TV remotes (`tv:`), desktop
  windows, and phones (`touch:`).
- **One dark stylesheet.** `src/client/index.html` sets `<html class="dark">`,
  and `src/client/index.css` defines Couch's `:root` tokens on a black ground
  (`#000`) with white ink (`#fff`), Mona Sans for display and headings, Inter
  Tight for UI copy, artwork-tinted room lighting (`.room`), and glass surfaces
  (`.bar-glass`). It does not import `@avoid.quest/ui/tokens.css` or
  `@avoid.quest/ui/core.css`.
- **One shared audio block in use.** The openDAW FX drawer
  (`src/client/components/FxControls.tsx`) imports `AudioKnob` from
  `@avoid.quest/ui/audio-knob` and scans only that subpath via `@source` in
  `src/client/index.css`. The knob reads Couch's palette variables (`--border`,
  `--foreground`, `--muted`, `--ring`) without loading
  `@avoid.quest/ui/core.css` or `@base-ui/react`.

## Direction: theme tokens first, primitives later

`@avoid.quest/ui` exposes two layers that do not have to land together:

1. **Token and theme layer** (`tokens.css`, `core.css`): semantic OKLCH neutral
   and status tokens (`--success`, `--warning`, `--info`, `--destructive`),
   meter tokens (`--meter-safe`, `--meter-warn`, `--meter-clip`), control
   heights (`--control-height*`), and shared radius and shadow utilities.
2. **Primitive and block layer** (`@avoid.quest/ui` plus subpath entries):
   Base UI React primitives (`@base-ui/react`) and audio/media blocks
   (`AudioKnob`, `AudioSlider`, `FaderSlider`, `LevelMeter`,
   `ParameterControl`, `NumericInput`). Currently `AudioKnob` is the only
   standalone audio subpath (`@avoid.quest/ui/audio-knob`); `LevelMeter` is
   stateless but exported only from the root entry, while `FaderSlider` and
   `ParameterControl` depend on `@base-ui/react` primitives and cannot be
   decoupled with CSS variables alone.

Rather than swapping out `radix-ui` in one pass, the clearer direction is to
align Couch's CSS token layer with `@avoid.quest/ui` first, and evaluate
primitive migration only after TV and portal constraints are proven.

## Constraints any redesign must preserve

Before importing `@avoid.quest/ui/core.css` or moving any local component off
`radix-ui`, Couch needs parity on five behaviours documented in
[design](../design.md) and implemented in `src/client/index.css`:

- **Pure-black living-room palette.** Because `src/client/index.html` already
  sets `html.dark`, importing `@avoid.quest/ui/core.css` would activate Kit's
  dark `color-scheme` and `.dark` tokens (`--background: oklch(0.145 0 0)`). A
  Couch theme layer would need to override `.dark` (and `:root`) back to pure
  black (`#000`), Mona Sans / Inter Tight instead of Geist, and flat surfaces
  without cards or bordered panels.
- **TV focus inversion and pointer suppression.** On TV (`body.tv-presentation`),
  focus inverts to white with black ink, synthetic Phone Remote focus uses
  `[data-keyboard] .tv-presentation :focus`, and pointer hover is suppressed.
  Shared primitives would need to follow those variants without adding
  competing rings or hover fills.
- **Touch targets at 44 px.** Couch's `touch:` variant raises `control-sm`,
  `control`, `control-lg`, and `field` to 44 px on phones and coarse pointers.
- **Zoom-aware portals (`--interface-scale`).** Couch scales `#root` and
  portalled overlays (`Dialog`, `AlertDialog`, `Select`, `Popover`,
  `DropdownMenu`) with `zoom: var(--interface-scale)` and viewport-clamped
  `max-height`/`max-width`. Replacing Radix `[data-slot="..."]` portals with
  Base UI positioners needs testing so popovers and menus still anchor and
  clamp cleanly when interface scale changes in Settings.
- **Capsule controls vs kit radii.** Couch makes controls capsules
  (`rounded-full`), tiles and menu rows `rounded-md`, and floating surfaces
  `rounded-lg`. Shared primitives must either honour Couch's radius tokens or
  accept overrides without fighting default styles.

## Incremental path to explore

1. **Standalone audio blocks via subpath imports (now / near term).**
   Follow the `FxControls.tsx` pattern (`@avoid.quest/ui/audio-knob`) as live
   sound grows the expert buffer, delay, and routing controls described in
   [vision](vision.md). If Couch also wants peak/clip metering in those panels
   (a proposal here, separate from [vision](vision.md) and from Couch's
   current-ink `Level` bars in `src/client/components/Level.tsx`), exporting
   `LevelMeter` on its own subpath in `kit` would let Couch adopt it without
   pulling in `@base-ui/react`. Adopting `FaderSlider` or `ParameterControl`
   would wait for Base UI support.
2. **Token convergence in `src/client/index.css` (medium term).**
   Align Couch's token names with `@avoid.quest/ui/tokens.css` where they
   overlap, while keeping Couch's living-room palette (`#000`, `--bar`,
   `--fill-hover`, `--gutter`, `.room`, `.bar-glass`), typography, and
   `tv:`/`touch:` variants intact. Any coloured meter tokens
   (`--meter-safe`/`--meter-warn`/`--meter-clip`) would be new colour in Couch,
   which today limits colour outside artwork to danger red
   ([design](../design.md#room-glass-and-stage)).
3. **Evaluate Base UI primitive migration screen by screen (long term, optional).**
   Keep `src/client/components/ui` as-is until `@avoid.quest/ui` primitives can
   cleanly carry Couch's TV focus inversion, `touch:` target sizing, and
   `--interface-scale` portal clamping. Verify any migration across all three
   reference viewports in [design](../design.md#see-the-tv-in-a-browser): TV
   (1920×1080), desktop (1440×900), and phone (390×844).

## Open questions for a future pass

- **Theme architecture:** Should Couch become a pure-black `.dark` override on
  top of `@avoid.quest/ui/tokens.css`, or should `@avoid.quest/ui` grow an
  explicit theme-preset layer (fonts, radii, control heights, dark-only surface
  values) shared across `avoid.quest`, `feed.avoid.quest`, and Couch?
- **Portal scaling with Base UI:** Does Base UI's positioning engine handle
  `zoom: var(--interface-scale)` cleanly on Chromium, Safari/WebKit, and
  Electron, or should interface scaling move to root `font-size` first?
- **Expert audio panels vs living-room chrome:** Should audio blocks
  (`AudioKnob`, and potentially a standalone `LevelMeter` with meter colour
  tokens) stay confined to expert audio panels (FX, live sound), keeping
  Couch's monochrome `Level` bars and Video.js `TimeSlider` on the main
  living-room surfaces?
- **Radix removal bar:** Is there enough shared gain in replacing the 21
  `radix-ui`-backed local components (and 13 plain wrappers) to justify
  re-testing every TV remote flow, or is sharing tokens plus standalone audio
  blocks the right steady state?
