// The workbench as a person has it: its grid read from the page's text and the computed colour of
// its cells, and real key presses. The page's internals are never called.

export const GRID = '[id^="workbench-"]'
export const pause = (ms) => new Promise((settle) => setTimeout(settle, ms))

/**
 * What the page shows: the grid's rows, without the margin a pane draws, then what it tells a screen reader of each pane's state. A
 * running terminal's row is only "Terminal"; its session, backend and epoch are said there.
 */
export const lines = async (page) =>
  (
    await page
      .evaluate((grid) => {
        const states = [...document.querySelectorAll('[id$="_2f_status"]')].map((node) => node.textContent)
        return [document.querySelector(grid)?.innerText ?? '', ...states].join('\n')
      }, GRID)
      .catch(() => '')
  )
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
export const screen = async (page) => (await lines(page)).join('\n')

export async function waitFor(page, test, what, ms = 25_000) {
  const re = test instanceof RegExp ? test : undefined
  const until = Date.now() + ms
  let text = ''
  while (Date.now() < until) {
    text = await screen(page)
    const hit = re ? text.match(re) : test(text)
    if (hit) return hit
    await pause(250)
  }
  throw new Error(`Never saw ${what}. The page showed:\n${text.slice(0, 700)}`)
}

/** Runs the command of this title from the page's command list. */
export async function command(page, title) {
  for (let attempt = 0; ; attempt++) {
    await page.keyboard.press('Meta+Alt+a')
    const open = await waitFor(page, /Commands/, 'the command list', 4_000).catch((error) => {
      if (attempt === 4) throw error
    })
    if (open) break
  }
  await page.keyboard.type(title, { delay: 15 })
  await waitFor(page, (text) => text.split(title).length > 2, `the command ${title}`)
  await page.keyboard.press('Enter')
}

/** Waits until the saved layout is there: it replaces what is open, a list being typed in too. */
export async function settled(page) {
  let tabs
  for (let same = 0, tries = 0; same < 6 && tries < 60; tries++) {
    const now = (await lines(page))[0]
    same = now && now === tabs ? same + 1 : 0
    tabs = now
    await pause(250)
  }
}

/**
 * Does what loads the page, and waits for the account's saved layout: it replaces what is open when it comes, however late that is.
 * The page reads its own copy too before it shows either, which takes up to a second and a half after the answer.
 */
export async function loaded(page, load) {
  const layout = page.waitForResponse((answer) => answer.request().method() === 'GET' && answer.url().includes('/api/workbench/v1/'), { timeout: 120_000 })
  await Promise.all([layout, load()])
  await pause(2500)
  await waitFor(page, /[⤢⤡]/, 'the workbench', 120_000)
  await settled(page)
}

/** The list of terminals and programs. `Terminal` itself starts a shell at once, so it is not asked. */
export async function openChooser(page) {
  const listed = /Shell on |Start a new process/
  await settled(page)
  // Nothing can be chosen until the host has named a workspace, so ask again until it opens. A list in a pane without the keyboard
  // does not count: with the pane that has it made the only one, it is gone.
  for (let attempt = 0; ; attempt++) {
    await maximised(page, true)
    if (listed.test(await screen(page))) return
    await command(page, 'Change profile / Attach session')
    await waitFor(page, listed, 'the list of terminals', 8_000).catch((error) => {
      if (attempt === 4) throw error
    })
  }
}

/** The pane with the keyboard has the whole page, or its own place. A layout is saved and opened either way. */
export async function maximised(page, whole) {
  // The sign that gives the others their place back. The word beside it goes when there are many tabs.
  const is = (text) => text.includes('⤡') === whole
  for (let attempt = 0; !is(await screen(page)); attempt++) {
    await page.keyboard.press('Meta+Alt+m')
    await waitFor(page, is, whole ? 'the pane to be maximised' : 'the other panes', 4_000).catch((error) => {
      if (attempt === 4) throw error
    })
  }
}

/**
 * The colour `re` is drawn in: of its first character that is not blank, in the first grid row that
 * has it and not `notIn`. A row holds one element for each run of cells that look the same.
 */
export const colour = (page, re, notIn) =>
  page.evaluate(
    ([grid, source, notIn]) => {
      const re = new RegExp(source)
      for (const row of document.querySelectorAll(`${grid} pre`)) {
        const hit = row.textContent.match(re)
        if (!hit || (notIn && row.textContent.includes(notIn))) continue
        let before = hit.index + hit[0].search(/\S/)
        for (const run of row.children) {
          if (before < run.textContent.length) return getComputedStyle(run).color
          before -= run.textContent.length
        }
      }
      return null
    },
    [GRID, re.source, notIn],
  )

/** Where `needle` is drawn, to point at: the middle of its last place in the grid, and not in a tab's title. */
export const place = (page, needle) =>
  page.evaluate(
    ([grid, needle]) => {
      for (const row of [...document.querySelectorAll(`${grid} pre`)].reverse()) {
        const at = row.textContent.lastIndexOf(needle)
        if (at < 0 || /^\s*×/.test(row.textContent.slice(at + needle.length))) continue
        const texts = document.createTreeWalker(row, NodeFilter.SHOW_TEXT)
        const middle = at + Math.floor(needle.length / 2)
        for (let node = texts.nextNode(), before = 0; node; before += node.length, node = texts.nextNode()) {
          if (before + node.length <= middle) continue
          const range = document.createRange()
          range.setStart(node, middle - before)
          range.setEnd(node, middle - before + 1)
          const box = range.getBoundingClientRect()
          return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
        }
      }
      return null
    },
    [GRID, needle],
  )

/**
 * Moves the chooser's selection to the row whose title matches, then presses `key` (Enter
 * chooses or attaches). The chosen row is told by its colours, not by a marker: an unchosen
 * row is drawn in the headings' colour.
 */
export async function choose(page, re, key = 'Enter') {
  await page.keyboard.press('Home')
  await pause(250)
  const plain = await colour(page, /^\s*Start a new process/)
  for (let i = 0; i < 400; i++) {
    const drawn = await colour(page, re)
    if (plain && drawn && drawn !== plain) return void (await page.keyboard.press(key))
    await page.keyboard.press('ArrowDown')
    await pause(120)
  }
  throw new Error(`No chooser row matched ${re}:\n${(await screen(page)).slice(0, 500)}`)
}

export const say = async (page, command) => {
  await page.keyboard.type(command)
  await page.keyboard.press('Enter')
}

/**
 * Records each line matching `re` as the page first shows it, until the returned function is called.
 * The page is read from inside, every 40 ms: what it says for half a second falls between reads from here.
 */
export async function watch(page, re) {
  await page.evaluate(
    ([grid, source, flags]) => {
      const re = new RegExp(source, flags)
      const seen = new Map()
      const from = performance.now()
      const timer = setInterval(() => {
        for (const line of (document.querySelector(grid)?.innerText ?? '').split('\n'))
          if (re.test(line) && !seen.has(line.trim())) seen.set(line.trim(), Math.round(performance.now() - from))
      }, 40)
      window.__watched = () => {
        clearInterval(timer)
        return [...seen].map(([line, ms]) => ({ ms, line }))
      }
    },
    [GRID, re.source, re.flags],
  )
  return () => page.evaluate(() => window.__watched())
}
