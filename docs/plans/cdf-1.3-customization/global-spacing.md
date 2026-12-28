# Applying CDF layout across Theorem

## Why Notes looked different

The profile resolved values for group and section gaps, but ordinary utility
classes still used a fixed scale. The Notes dock also requested 498 CSS pixels
for tools regardless of what the shell left for the editor. The page styles and
outline looked for headings that the current Automerge editor does not emit.

## Implementation plan

1. Resolve spacing at the app root and again at each appearance scope, including
   portal roots. Route common gap, sibling spacing, padding and margin utilities
   through the same scale. Use the profile unit for fine spacing, step 2 for
   related items, 4 for groups and 8 for sections. Interpolate between those
   anchors and cap the fine step so compact groups keep their ordering.
2. Reserve the main and auxiliary minimum widths and one gap when deciding
   whether the shell can keep the sidebar docked. Measure each split inside its
   own content box. When the document and tools cannot fit, keep the document
   mounted and offer the tools over it. Wait for spare room before redocking.
3. Apply the same column to Notes metadata, properties and editor content.
   Preserve explicit text sizes and wide and full pages. Give heading blocks
   their type roles and use headings in the focused pane for the outline.
4. Verify the generated utilities, panel reconciliation and outline updates.
   Exercise the Notes workspace at 390, 1000, 1440 and 1728 CSS pixels with a
   second dock open. Check that tools are reachable, that the phone layout
   returns to columns, and that group overrides affect both gap and padding.
   Run the dark chat oracle to check the composer, sheet and navigation.

## Coverage boundaries

The shared stylesheet applies to every route using the app entry point.
It maps the common spacing steps from 0.5 through 8. Size utilities, explicit
lengths, transforms, drawings, third-party editor internals and terminal cell
coordinates keep their own geometry. A control with an explicit inset can
adopt the shared steps or consume the semantic variables directly.

Track surface-specific evidence in `src/lib/cdf/surface-ledger.ts`. Keep partial
entries until their acceptance cases have been exercised, including notebook
artifacts, custom profiles, keyboard navigation and enlarged type. An inherited
spacing scale alone cannot establish that every screen works at every size.

## Notes measurements

The Chromium workspace story keeps Compare open alongside Notes. At a window
width of 1,440 CSS pixels, the document grew from 315 to 481 pixels while the
tools went from 428 to 260. At 390 pixels the document had 374 pixels and Tools
opened over it. The scroll container had zero horizontal overflow and every
editor block stayed inside it at all four test widths.

[Before](notes-before.png) · [After](notes-after.png) · [Narrow](notes-narrow.png)

The original fixture stored a single Markdown paragraph. The updated fixture
supplies heading blocks, so the Outline and heading styles can be exercised.
This does not convert existing notes. The story has no live Theorem API and
displays the missing configuration message in its object navigation.

Better Design `inspect-spacing` across `390×960`, `1440×960`, and `1728×960`
(`sc_0cc8ba2d86e842b2adb5c54e8c21caf3`, `sc_4e84fbad38c34053a9f0ed7ea131f13e`,
`sc_a758038d3d6e4ec8a1e0510ba6641985`) now passes with **0 critical, 0 serious,
and 9 moderate** findings (spacing score 55/100; `check-comprehension` passed).
Moving the painted paper surface onto `.notes-dock .dv-render-overlay` gave
each Notes pane DOM ownership of its own scrolling content, refining `.notes-dock .dv-tab`
padding (`16px` start / `12px` end, `12px` tab label, `32px` height) eliminated
narrow-viewport tab overflow and cramping, and inset positioning on
`ActivityCompact` kept the floating activity preview clear of pane edges.
Updated screenshots ([After](notes-after.png), [Narrow](notes-narrow.png)) were
visually inspected.
