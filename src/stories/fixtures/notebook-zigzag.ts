// SOURCING: none — a committed fixture: the zig-zag notebook as an agent would
// send it, in the Observable form `write_app` takes. It is the notebook half of
// the presentation contract's AP-11 exemplar (contract §7, §11): one cell
// nominates its output for the stage with the `theorem.stage` mark and draws a
// real chart, one input is a named control registered through `views.param`, and
// the outputs around them stay inspectable in the same scroll.
//
// The model is the one the App exemplar plays: plain gradient descent on
// f(x, y) = (x² + y²/8)/2, whose axes contract by (1 - η) and (1 - η/8) each
// step. At the opening rate (1.6) the steep axis changes sign every step while
// both shrink, so the path crosses the valley floor instead of gliding.
//
// What a browser check reads off it, the way the App exemplar reports its run
// (gradient-descent-kit): `data-zig-stage-runs` counts the stage cell's own
// runs, so a re-execution is seen without pixels, and the named control is the
// one `window.theorem.controls.list()` holds.
import { ObservableForm } from '@/lib/notebooks/forms'
import type { ObservableNotebook } from '@/lib/notebooks/forms'
// The publication itself, as `write_app` takes it: one file, so the scripted
// agent that writes it at the real stack (scripts/e2e/presentation-notebook-app.mjs)
// and the story that mounts it send the same cells.
import publication from './notebook-zigzag.json?raw'

/** The notebook's document id, as its part and the story route name it. */
export const ZIGZAG_DOCUMENT = 'zigzag-notebook'

export const ZIGZAG_TITLE = 'Zig-zag or glide: one learning rate, two axes'

/** The document's cells, in reading order, read as the form this build takes. */
export const zigzagNotebook: ObservableNotebook = ObservableForm.parse(
  JSON.parse(publication),
)
