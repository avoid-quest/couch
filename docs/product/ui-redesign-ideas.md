# UI redesign ideas: aligning with `@avoid.quest/ui`

Couch takes its buttons, fields, menus, dialogs and sheets from
`@avoid.quest/ui`, as `avoid.quest` and `feed.avoid.quest` do, and gives them its
own look ([design](../design.md)). These notes are what is left to explore.
Nothing here is scheduled.

- **Expert audio blocks.** Live sound grows the expert buffer, delay and routing
  controls described in [vision](vision.md). They could follow the FX drawer
  (`src/client/components/FxControls.tsx`), which takes its knob from
  `@avoid.quest/ui/audio-knob`. The package also has `FaderSlider`,
  `ParameterControl` and `LevelMeter`.
- **Coloured meters.** `LevelMeter` shows peaks and clipping in its own colours
  (`--meter-safe`, `--meter-warn`, `--meter-clip`). Couch limits colour outside
  artwork to danger red
  ([design](../design.md#room-glass-and-stage)), and its own `Level` bars
  (`src/client/components/Level.tsx`) use the current ink. Should coloured
  meters stay confined to expert audio panels (FX, live sound), with the
  monochrome `Level` and Video.js's `TimeSlider` on the living-room surfaces?
