// The one place a script says where the message box is typed into.
//
// The composer's name and role ("Message input", textbox) sit on its holder; what
// holds text and takes keys is a block inside it (a contenteditable paragraph,
// heading, list item...). The holder is not itself editable, so `fill`, `type`
// and `press` aimed at the role find nothing to write in. This finds the first
// block that is writable, and only once the composer's page has mounted: until
// the engine marks itself ready its editor is inert and a fill lands nowhere,
// so a locator that waits for the block also waits for the composer.
//
// Pure: no browser, no side effects, so any script may import it.

/** The first writable block of a composer, once its engine is ready. */
export const COMPOSER_BLOCK =
  '.theorem-composer-engine [data-composer-ready="true"] [data-block-id][contenteditable="true"]'

/**
 * The block to type into, in `scope` (a page, or a locator holding the composer).
 * Playwright waits for it as it does for any locator.
 */
export function composerInput(scope) {
  return scope.locator(COMPOSER_BLOCK).filter({ visible: true }).first()
}
