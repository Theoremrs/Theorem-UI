// Native browser behavior around the actual ComposerEditor and assistant-ui
// form. No Theorem server or model call is made. E2E_CHROMIUM may identify an
// installed browser; otherwise install playwright-core's expected Chromium.
//
//   node scripts/e2e/composer.mjs
//   node scripts/e2e/composer.mjs --built
//
// The composer is ComposerEngine: Editor.js block editables over an Automerge
// `theorem.page`. Its input is a holder of block editables, and its code blocks
// are their own CodeMirror views, so the caret, the code block, the selected
// text and the link's address field are read the way the engine states them.
import { chromium, firefox } from 'playwright-core'
import { servePage } from './harness.mjs'

const served = await servePage('composer')
const checks = []
const check = (name, pass, detail) => {
  checks.push(pass)
  console.log(
    `${pass ? 'ok  ' : 'FAIL'} ${name}${detail === undefined ? '' : `: ${JSON.stringify(detail)}`}`,
  )
}
let browser

try {
  const engine = process.argv.includes('--firefox') ? firefox : chromium
  browser = await engine.launch({
    executablePath: engine === chromium ? process.env.E2E_CHROMIUM : undefined,
  })
  // Chromium lets the page write the clipboard a real paste then reads.
  const context = await browser.newContext(
    engine === chromium
      ? { permissions: ['clipboard-read', 'clipboard-write'] }
      : {},
  )
  const page = await context.newPage()
  const pageErrors = []
  page.on('pageerror', (error) => {
    if (!pageErrors.includes(error.message))
      console.error(error.stack ?? error.message)
    pageErrors.push(error.message)
  })
  await page.goto(served.url)
  const input = page.getByRole('textbox', { name: 'Message input' })
  await input.waitFor()
  await page.locator('[data-note-engine]').waitFor({ state: 'visible' })
  check(
    'the engine is the mounted input',
    (await page.locator('[data-note-engine] [data-block-id]').count()) > 0,
  )
  // The input is a holder of block editables: putting the caret in the message
  // text is a click on the first block.
  const caretIntoInput = async () => {
    await page.locator('[data-note-engine] [data-block-id]').first().click()
  }
  // "The composer kept the caret": the input holds the caret's element. Read
  // strictly -- nothing here accepts a caret that left the message input.
  const caretInInput = () =>
    input.evaluate((el) => el.contains(document.activeElement))
  const sent = () => page.getByTestId('sent-count').textContent()
  const submits = () => page.getByTestId('submit-count').textContent()
  const draft = () => page.getByTestId('draft').textContent()
  const attachments = () => page.getByTestId('attachments').textContent()
  const load = async (name) => {
    await page
      .getByRole('button', { name: `Load ${name}`, exact: true })
      .click()
    await page.waitForFunction(
      () =>
        document.querySelector('[data-testid="sent-count"]').textContent ===
        '0',
    )
  }

  // The message box is one stop in the tab order, however many blocks it holds: Tab and Shift+Tab reach the
  // block the person was last in (the end of the draft the first time), with their caret or selection, and
  // one more Tab leaves the box.
  await load('Empty')
  await page.locator('[data-note-engine] [data-block-id]').first().click()
  await page.evaluate(() =>
    navigator.clipboard.writeText('alpha beta\n\ngamma delta epsilon'),
  )
  await page.keyboard.press('ControlOrMeta+V')
  await page.waitForFunction(
    () =>
      document.querySelector('[data-testid="draft"]').textContent ===
      'alpha beta\n\ngamma delta epsilon',
  )
  await page.evaluate(() => {
    const shell = document.querySelector('[data-slot="aui_composer-shell"]')
    for (const [id, place] of [
      ['tab-before', 'before'],
      ['tab-after', 'after'],
    ]) {
      const stop = document.createElement('input')
      stop.id = id
      shell[place](stop)
    }
  })
  // The caret is given back a moment after the focus arrives; read it once that has passed.
  const focused = async () => {
    await page.waitForTimeout(80)
    return page.evaluate(() => {
      const el = document.activeElement
      const selection = getSelection()
      return el?.dataset?.blockId
        ? {
            block: el.textContent,
            offset: selection?.anchorOffset ?? -1,
            selected: selection?.toString() ?? '',
          }
        : { outside: `${el?.tagName}#${el?.id}` }
    })
  }
  // Shift+Tab from after the box passes the buttons that follow the text, then enters it once.
  const backIn = async () => {
    await page.locator('#tab-after').focus()
    for (let step = 0; step < 6; step += 1) {
      await page.keyboard.press('Shift+Tab')
      const where = await focused()
      if (where.outside === undefined) return where
    }
    return { outside: 'never entered' }
  }
  await page.locator('#tab-before').focus()
  await page.keyboard.press('Tab')
  const first = await focused()
  await page.keyboard.press('Tab')
  const leaves = await focused()
  const backwards = await backIn()
  check(
    'Tab and Shift+Tab reach the end of the draft the first time, and one more Tab leaves the box',
    first.block === 'gamma delta epsilon' &&
      first.offset === 'gamma delta epsilon'.length &&
      backwards.block === 'gamma delta epsilon' &&
      backwards.offset === 'gamma delta epsilon'.length &&
      leaves.outside !== undefined,
    { first, leaves, backwards },
  )
  // Select a word in the first block, leave, and come back by either key.
  const firstBlock = page.locator('[data-note-engine] [data-block-id]').first()
  await firstBlock.click()
  await page.keyboard.press('Home')
  for (let step = 0; step < 4; step += 1)
    await page.keyboard.press('Shift+ArrowRight')
  const word = await focused()
  await page.locator('#tab-before').focus()
  await page.keyboard.press('Tab')
  const back = await focused()
  const backAgain = await backIn()
  check(
    'Tab and Shift+Tab give back the selection that was left, in the block it was in',
    word.selected !== '' &&
      back.block === 'alpha beta' &&
      back.selected === word.selected &&
      backAgain.block === 'alpha beta' &&
      backAgain.selected === word.selected,
    { word, back, backAgain },
  )
  check(
    'a screen reader finds one textbox named Message input',
    (await page.getByRole('textbox', { name: 'Message input' }).count()) === 1,
  )

  // What is typed is what is sent: an underscore inside a word is an underscore, a typed pair closes into a
  // mark that ends where it was closed, and one undo gives back the characters that were typed.
  await load('Empty')
  await caretIntoInput()
  await page.keyboard.type('use snake_case_name here and my_var_2 and ', {
    delay: 25,
  })
  await page.waitForTimeout(150)
  const identifiers = await draft()
  await page.keyboard.type('*star*', { delay: 25 })
  await page.keyboard.type(' and more', { delay: 25 })
  await page.waitForTimeout(150)
  const star = await draft()
  check(
    'snake_case_name and my_var_2 typed key by key are sent as typed',
    identifiers === 'use snake_case_name here and my_var_2 and ',
    identifiers,
  )
  check(
    'a typed *star* is italic over star only: what follows it is plain',
    star === 'use snake_case_name here and my_var_2 and *star* and more',
    star,
  )
  // An underscore is never syntax in the composer: code names are sent with exactly the underscores typed.
  for (const line of [
    'Open __init__.py, __main__ and _private_ and _x_ and __y__ now',
    '**__init__** and _a **b** c_',
  ]) {
    await load('Empty')
    await caretIntoInput()
    for (const character of line)
      character === '\n'
        ? await page.keyboard.press('Shift+Enter')
        : await page.keyboard.type(character, { delay: 12 })
    await page.waitForTimeout(200)
    const sentLine = await draft()
    check(
      `${JSON.stringify(line)} is sent with the underscores that were typed`,
      sentLine === line,
      sentLine,
    )
  }
  await load('Empty')
  await caretIntoInput()
  await page.keyboard.type('x *pair*', { delay: 25 })
  await page.keyboard.press('Control+z')
  await page.waitForTimeout(200)
  check(
    'one undo after a typed pair gives back the characters that were typed',
    (await input.evaluate((el) => el.innerText.trim())) === 'x *pair*',
    await input.evaluate((el) => el.innerText),
  )

  // A fence typed under a line of text (after Shift+Enter) is a fence: it opens a code block after the text, and
  // Enter in it is the code's own, not a send of half a fence.
  await load('Empty')
  await caretIntoInput()
  await page.keyboard.type('Before', { delay: 25 })
  await page.keyboard.press('Shift+Enter')
  await page.keyboard.type('```ts', { delay: 40 })
  await page.waitForTimeout(250)
  // The word ends with a space; Enter then is a line of the code.
  await page.keyboard.press('Space')
  await page.keyboard.type('const a = 1', { delay: 20 })
  await page.keyboard.press('Enter')
  await page.waitForTimeout(250)
  check(
    'a fence typed under a line of text opens a code block, and Enter in it sends nothing',
    (await page.locator('[data-note-engine] [data-kind="code"]').count()) ===
      1 &&
      (await sent()) === '0' &&
      (await draft()).startsWith('Before\n\n```ts\nconst a = 1'),
    { draft: await draft(), sent: await sent() },
  )

  // Typing in the middle of a line goes in at the caret, a character at a time.
  await load('Plain')
  await caretIntoInput()
  await page.keyboard.press('End')
  for (let step = 0; step < 4; step += 1) await page.keyboard.press('ArrowLeft')
  await page.keyboard.type('XY')
  check(
    'typing in the middle of a line goes in at the caret',
    (await draft()) === 'First paragXYraph',
    await draft(),
  )
  await page.keyboard.press('Home')
  await page.keyboard.type('>')
  check(
    'typing at the start of a line goes in at the start',
    (await draft()) === '>First paragXYraph',
    await draft(),
  )

  await load('Plain')
  await caretIntoInput()
  await page.keyboard.press('End')
  await page.keyboard.press('Shift+Enter')
  await page.keyboard.type('Second paragraph')
  check(
    'Shift+Enter writes a new line without submitting',
    (await sent()) === '0' &&
      (await submits()) === '0' &&
      (await draft()).includes('\nSecond paragraph'),
    await draft(),
  )
  const multiline = await draft()
  await page.keyboard.press('Enter')
  await page.waitForFunction(
    () =>
      document.querySelector('[data-testid="sent-count"]').textContent === '1',
    undefined,
    { timeout: 2000 },
  )
  check(
    'Enter submits exactly the document shown',
    (await submits()) === '1' &&
      (await page.getByTestId('sent').textContent()) ===
        JSON.stringify([multiline]),
  )

  await load('Code')
  const code = page.locator('.cm-content')
  await code.waitFor({ state: 'visible' })
  await code.click()
  await page.keyboard.press('End')
  await page.keyboard.press('Enter')
  await page.keyboard.type('const second = 2')
  check(
    'Enter edits the real CodeMirror block without submitting',
    (await sent()) === '0' &&
      (await submits()) === '0' &&
      (await draft()).includes('const first = 1\nconst second = 2'),
    await draft(),
  )
  await page.keyboard.press('Control+Enter')
  await page.waitForFunction(
    () =>
      document.querySelector('[data-testid="sent-count"]').textContent === '1',
  )
  check(
    'Control+Enter from CodeMirror submits once and keeps its code fence',
    (await submits()) === '1' &&
      (await page.getByTestId('sent').textContent()) ===
        JSON.stringify(['```ts\nconst first = 1\nconst second = 2\n```']),
  )

  await load('Empty')
  await caretIntoInput()
  await page.keyboard.type('```c++')
  await page.keyboard.press('Enter')
  await page.keyboard.type('a / b')
  const blockCount = () =>
    page.locator('[data-note-engine] [data-block-id]').count()
  const inCodeView = () =>
    page.evaluate(() => document.activeElement?.closest('.cm-editor') !== null)
  const blocksInCode = await blockCount()
  await page.keyboard.press('Tab')
  check(
    'a punctuated fence enters code and Tab indents it',
    (await sent()) === '0' &&
      (await draft()).includes('```c++\n  a / b\n') &&
      (await blockCount()) === blocksInCode,
    await draft(),
  )

  // The view keeps Tab for indentation, so Escape is the way out of a code block, forwards and backwards. The
  // block editor reads the same Tab on the block's holder and, at the end of the draft, would add a paragraph
  // and cancel the key: Tab itself may not add one, and neither way out may be closed.
  await page.keyboard.press('Escape')
  await page.keyboard.press('Tab')
  const outForwards = !(await inCodeView())
  await code.click()
  await page.keyboard.press('Escape')
  await page.keyboard.press('Shift+Tab')
  const outBackwards = !(await inCodeView())
  check(
    'Escape then Tab, and Escape then Shift+Tab, leave a code block without adding a block',
    outForwards && outBackwards && (await blockCount()) === blocksInCode,
    { outForwards, outBackwards, blocksInCode, blocks: await blockCount() },
  )
  await code.click()

  await page.keyboard.press('Alt+ArrowDown')
  check('Alt+Down leaves code in the composer', await caretInInput())
  await load('Empty')
  await caretIntoInput()
  await page.keyboard.type('```')
  await page.keyboard.press('Enter')
  await code.waitFor()
  const python = [
    'from pathlib import Path',
    '',
    'def read_lines(path: Path) -> list[str]:',
    '    with path.open("r", encoding="utf-8") as stream:',
    '        return [line.strip() for line in stream if line.strip()]',
    '',
    'if __name__ == "__main__":',
    '    for line in read_lines(Path("notes.txt")):',
    '        print(line)',
  ].join('\n')
  await page.keyboard.insertText(python)
  const detected = await page
    .waitForFunction(() =>
      document
        .querySelector('[data-testid="draft"]')
        .textContent.startsWith('```python\n'),
    )
    .then(
      () => true,
      () => false,
    )
  check(
    'a bare fence loads the detector and adds the inferred language',
    detected && (await draft()) === `\`\`\`python\n${python}\n\`\`\``,
    await draft(),
  )
  await load('Empty')
  await page.getByRole('button', { name: 'Insert code block' }).click()
  await code.waitFor()
  check(
    'explicit insertion focuses code',
    await code.evaluate((el) => document.activeElement === el),
  )
  await page.keyboard.press('ControlOrMeta+z')
  check(
    'one undo removes the inserted block',
    (await code.count()) === 0 && (await draft()) === '',
  )
  await page.keyboard.press('ControlOrMeta+Shift+z')
  check('redo restores the inserted block', (await code.count()) === 1)

  const paste = (plain, html) =>
    input.evaluate(
      (el, clipboard) => {
        const data = new DataTransfer()
        if (clipboard.plain) data.setData('text/plain', clipboard.plain)
        if (clipboard.html) data.setData('text/html', clipboard.html)
        const event = new ClipboardEvent('paste', {
          bubbles: true,
          cancelable: true,
          clipboardData: data,
        })
        Object.defineProperty(event, 'clipboardData', { value: data })
        return !el.dispatchEvent(event)
      },
      { plain, html },
    )
  for (const [name, plain, html, expected] of [
    ['plain fence', '```ts\n  a / b\n```', '', '```ts\n  a / b\n```'],
    [
      'rich literal fence',
      '```abc9\n  a / `b`\n```',
      '<p>```abc9</p><p>  a / `b`</p><p>```</p>',
      '```abc9\n  a / `b`\n```',
    ],
    [
      'semantic code',
      '',
      '<pre><code class="language-c++">a / b<br>    c</code></pre>',
      '```c++\na / b\n    c\n```',
    ],
  ]) {
    await load('Empty')
    await caretIntoInput()
    await page.keyboard.press('ArrowRight')
    const handled = await paste(plain, html)
    await page
      .waitForFunction(
        (text) =>
          document.querySelector('[data-testid="draft"]').textContent === text,
        expected,
        { timeout: 2000 },
      )
      .catch(() => undefined)
    check(`${name} preserves code and language`, (await draft()) === expected, {
      draft: await draft(),
      handled,
      blocks: await code.count(),
    })
  }
  await page.getByRole('button', { name: 'Send message' }).click()
  check(
    'immediate button send uses the pasted code',
    (await page.getByTestId('sent').textContent()) ===
      JSON.stringify(['```c++\na / b\n    c\n```']),
  )

  await load('Plain')
  await input.focus()
  const compositionPrevented = await input.evaluate((el) => {
    el.dispatchEvent(
      new CompositionEvent('compositionstart', { bubbles: true }),
    )
    const key = new KeyboardEvent('keydown', {
      key: 'Enter',
      isComposing: true,
      bubbles: true,
      cancelable: true,
    })
    el.dispatchEvent(key)
    el.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }))
    return key.defaultPrevented
  })
  check(
    'IME confirmation does not submit',
    !compositionPrevented && (await submits()) === '0',
  )

  await load('Code')
  await code.waitFor({ state: 'visible' })
  await page.locator('.language-button').click()
  const language = page.getByPlaceholder('Search language')
  await language.fill('typescript')
  await language.press('Enter')
  check(
    'Enter in the language search does not submit the surrounding form',
    (await sent()) === '0' && (await submits()) === '0',
    { sent: await sent(), submits: await submits() },
  )

  await load('Code')
  await code.waitFor({ state: 'visible' })
  const copy = page.locator('.copy-button')
  await copy.click()
  await copy.focus()
  await copy.press('Enter')
  check(
    'copy button click and keyboard activation do not submit',
    (await sent()) === '0' && (await submits()) === '0',
    { sent: await sent(), submits: await submits() },
  )

  // The selection's own controls: the toolbar a selected range raises, and the
  // address a link is given (chat/composer-selection). Both are raised over the
  // words that are selected: the text is selected in the first block, and the
  // address is typed into the field the link control draws.
  const selectMessageText = async () => {
    await load('Markdown')
    const block = page.locator('[data-note-engine] [data-block-id]').first()
    await block.click()
    await block.evaluate((el) => {
      const range = document.createRange()
      range.selectNodeContents(el)
      const selection = window.getSelection()
      selection.removeAllRanges()
      selection.addRange(range)
    })
  }
  const addressField = () => page.getByRole('textbox', { name: 'Link address' })

  // A control a composer does not put on screen fails its case with that as
  // the reason; it does not end the run before the cases after it.
  const onScreen = (locator, timeout = 5000) =>
    locator
      .first()
      .waitFor({ state: 'visible', timeout })
      .then(
        () => true,
        () => false,
      )

  await selectMessageText()
  await page.waitForFunction(
    () => window.getSelection()?.toString() === 'Select this text',
  )
  const bold = page.locator('[data-composer-formatting] [data-ec-action="mark:bold"]')
  const toolbar = await onScreen(bold)
  if (toolbar) await bold.click()
  check(
    'selection toolbar formatting leaves the message in the composer',
    toolbar &&
      (await sent()) === '0' &&
      (await submits()) === '0' &&
      (await draft()) === '**Select this text**',
    { draft: await draft(), toolbar },
  )

  if (toolbar) await bold.click()
  check(
    'pressing Bold again removes the mark from the same selection',
    toolbar && (await draft()) === 'Select this text' && (await sent()) === '0',
    { draft: await draft() },
  )

  await selectMessageText()
  await page.waitForFunction(
    () => window.getSelection()?.toString() === 'Select this text',
  )
  const link = page.locator('[data-composer-formatting] .ec-bubble').getByRole('button', { name: 'Link', exact: true })
  const offered = await onScreen(link)
  if (offered) await link.click()
  const address = addressField()
  const addressing = offered && (await onScreen(address))
  if (addressing) {
    await address.fill('https://example.com/docs')
    await address.press('Enter')
  }
  check(
    'Enter in the link address applies the link without sending the message',
    addressing &&
      (await sent()) === '0' &&
      (await submits()) === '0' &&
      (await draft()) === '[Select this text](https://example.com/docs)',
    { draft: await draft(), toolbar: offered, address: addressing },
  )
  // A real paste: the text goes on the system clipboard and the paste key
  // reads it back, so the browser builds the paste event itself.
  const realPaste = async (text) => {
    await page.evaluate((value) => navigator.clipboard.writeText(value), text)
    await page.keyboard.press('ControlOrMeta+V')
  }
  const until = (testId, test, timeout = 3000) =>
    page
      .waitForFunction(
        ([id, source]) =>
          new Function('text', `return ${source}`)(
            document.querySelector(`[data-testid="${id}"]`).textContent,
          ),
        [testId, test],
        { timeout },
      )
      .catch(() => undefined)
  const LONG = Array.from(
    { length: 120 },
    (_, line) => `Log line ${line + 1}: request served`,
  ).join('\n')
  const tile = page.locator('.aui-attachment-tile')

  await load('Empty')
  await caretIntoInput()
  await realPaste(LONG)
  await until('attachments', "text === 'Pasted text.txt'")
  check(
    'a long paste becomes a Pasted text attachment and leaves the draft empty',
    (await attachments()) === 'Pasted text.txt' && (await draft()) === '',
    { attachments: await attachments(), draft: (await draft()).slice(0, 40) },
  )
  await page
    .locator('.aui-attachment-tile[role="button"]')
    .waitFor({ state: 'visible', timeout: 3000 })
    .catch(() => undefined)
  check(
    "the tray shows the attachment element's tile, previewing the text",
    (await tile.count()) === 1 &&
      (await tile.getAttribute('aria-label')) === 'Preview Pasted text.txt',
    await tile.getAttribute('aria-label'),
  )
  await realPaste(LONG.toUpperCase())
  await until('attachments', "text.split('\\n').length === 2")
  check(
    'a second long paste is numbered apart from the first',
    (await attachments()) === 'Pasted text.txt\nPasted text 2.txt',
    await attachments(),
  )
  await page.getByRole('button', { name: 'Send message' }).click()
  await until('sent-count', "text === '1'")
  check(
    'a draft of pasted texts alone can be sent',
    (await sent()) === '1' && (await attachments()) === '',
    { sent: await sent(), attachments: await attachments() },
  )

  await load('Empty')
  await caretIntoInput()
  await realPaste(LONG)
  await page
    .locator('.aui-attachment-tile[role="button"]')
    .waitFor({ state: 'visible', timeout: 3000 })
  await tile.click()
  const body = page.locator('.aui-pasted-text-body')
  await body.waitFor({ state: 'visible' })
  check(
    'the tile opens the whole pasted text with its length',
    (await body.textContent()) === LONG &&
      (await page.locator('.aui-pasted-text-dialog').textContent()).includes(
        `120 lines · ${LONG.length.toLocaleString('en-US')} characters`,
      ),
  )
  // This page carries none of the app's styles, so the dialog is not laid
  // over the modal's inert layer; the button is pressed from the keyboard.
  await page.getByRole('button', { name: 'Paste inline' }).press('Enter')
  await until('attachments', "text === ''")
  await until('draft', "text.includes('Log line 120')")
  // The editor takes the cursor once the dialog has let go of the page, and
  // the caret is where the paste would have left it: after the text.
  await page
    .waitForFunction(
      () => document.activeElement?.closest('[data-block-id]') !== null,
      undefined,
      { timeout: 3000 },
    )
    .catch(() => undefined)
  await page.keyboard.type(' (end)')
  await until('draft', "text.endsWith('(end)')")
  check(
    'Paste inline puts the text in the draft, drops the tile and keeps the cursor there',
    (await attachments()) === '' &&
      (await draft()).startsWith('Log line 1: request served') &&
      (await draft()).endsWith('Log line 120: request served (end)') &&
      (await tile.count()) === 0 &&
      (await input.evaluate((el) => el.contains(document.activeElement))),
    {
      attachments: await attachments(),
      tail: (await draft()).slice(-40),
      tiles: await tile.count(),
      focused: await page.evaluate(() => document.activeElement?.className),
    },
  )

  await load('Empty')
  await caretIntoInput()
  await realPaste('A short note')
  await until('draft', "text === 'A short note'")
  check(
    'a short paste goes in the draft',
    (await draft()) === 'A short note' && (await attachments()) === '',
    { draft: await draft(), attachments: await attachments() },
  )

  // What is sent is what was typed: a pasted line break stays a line break, a blank line starts a paragraph,
  // and punctuation arrives without backslashes.
  await load('Empty')
  await caretIntoInput()
  await realPaste('cd app\nbun test\n\nsnake_case_fn C:\\temp 2*3 arr[0]\n')
  await until('draft', "text.endsWith('arr[0]')")
  await page
    .waitForFunction(
      () =>
        document.querySelectorAll(
          '[role="textbox"] [data-block-id][contenteditable="true"]',
        ).length === 2,
      undefined,
      { timeout: 2000 },
    )
    .catch(() => undefined)
  check(
    'a short multi-line paste keeps its lines and its punctuation',
    (await draft()) ===
      'cd app\nbun test\n\nsnake_case_fn C:\\temp 2*3 arr[0]' &&
      (await input
        .locator('[data-block-id][contenteditable="true"]')
        .count()) === 2,
    {
      draft: await draft(),
      blocks: await input
        .locator('[data-block-id][contenteditable="true"]')
        .count(),
    },
  )

  await load('Code')
  await code.waitFor({ state: 'visible' })
  await code.click()
  await page.keyboard.press('End')
  await page.keyboard.press('Enter')
  await realPaste(LONG)
  await until('draft', "text.includes('Log line 120')")
  check(
    'a long paste into a code block stays in the code',
    (await attachments()) === '' &&
      (await draft()).startsWith('```ts\nconst first = 1\nLog line 1:') &&
      (await draft()).includes('Log line 120: request served\n```'),
    { attachments: await attachments(), draft: (await draft()).slice(0, 60) },
  )

  check(
    'the composer raised no browser errors',
    pageErrors.length === 0,
    pageErrors,
  )
} finally {
  await browser?.close()
  await served.close()
}

const passed = checks.filter(Boolean).length
console.log(`\n${passed} of ${checks.length} checks passed`)
process.exit(passed === checks.length ? 0 : 1)
