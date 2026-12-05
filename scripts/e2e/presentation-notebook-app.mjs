// SOURCING: none: the AP-11 notebook's publication, read from the story
// fixture's own file so the real stack's agent writes exactly the cells the
// story path shows. The scripted model sends it with `write_app`'s `artifact`
// form; nothing here is a second copy of the notebook.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const dir = join(import.meta.dirname, '../../src/stories/fixtures')

/** What a person says to get it: the scripted model recognises this line. */
export const NOTEBOOK_ASK = 'Show the zig-zag notebook.'

/** The Observable publication, as `write_app` takes it. */
export const NOTEBOOK_PUBLICATION = JSON.parse(
  readFileSync(join(dir, 'notebook-zigzag.json'), 'utf8'),
)

/** Its document id, as the story fixture names it (the server assigns its own). */
export const NOTEBOOK_TITLE = NOTEBOOK_PUBLICATION.title
