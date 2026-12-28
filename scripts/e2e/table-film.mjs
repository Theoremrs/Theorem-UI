// SOURCING: ./media-stack.mjs (a real engine and UI over throwaway data) and
// ./media-lib.mjs (playwright-core).
//
// A person films a table's history: opens the starter, runs it, watches the frames count
// up, plays the film, and opens its sources. Then the one setting that matters is changed
// and the same graph makes another film. The engine is killed and started again, and what
// it kept is read back. Every frame is rendered by the local Blender through the graph;
// the events come from the graph's own scenario cells, which say they are a fixture.
//
//   THEOREM_SERVER=<binary> THEOREM_JS_CELL=<worker> \
//   THEOREM_BLENDER=<Blender> THEOREM_BLENDER_RESOURCES=<profile with Sverchok> \
//   THEOREM_FFMPEG=<ffmpeg> THEOREM_FFPROBE=<ffprobe> \
//   FILM_OUT=<folder> [FILM_QUALITY=draft|final] [FILM_CASES=S,T] [FILM_CLIP=20-22] \
//   E2E_CHROMIUM=<chrome> node scripts/e2e/table-film.mjs
//
// FILM_OUT keeps the films, their sources, the run records and the screenshots. For a long
// film, THEOREM_COMPUTE_HOME=<folder> keeps its frames, so a stopped one goes on from them,
// and FILM_KEEP=1 keeps the engine's data.
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { filmEnd } from './film-glb.mjs'

const OUT = resolve(process.env.FILM_OUT ?? 'film-out')
const QUALITY = process.env.FILM_QUALITY ?? 'draft'
const CASES = (process.env.FILM_CASES ?? 'S,T').split(',')
/** Only these seconds of the film, to check the way through it quickly. */
const CLIP = process.env.FILM_CLIP?.split('-')
const LONGEST_MS = QUALITY === 'final' ? 4 * 3600_000 : 3600_000
process.env.SHOTS = join(OUT, 'screens')
mkdirSync(process.env.SHOTS, { recursive: true })

const tools = Object.fromEntries(
  [
    'THEOREM_JS_CELL',
    'THEOREM_BLENDER',
    'THEOREM_BLENDER_RESOURCES',
    'THEOREM_FFMPEG',
    'THEOREM_FFPROBE',
    'THEOREM_NATIVE_CACHE',
    'THEOREM_COMPUTE_HOME',
  ].flatMap((name) => (process.env[name] ? [[name, process.env[name]]] : [])),
)
const { startStack } = await import('./media-stack.mjs')
const stack = await startStack({
  name: 'table-film',
  serverPort: 18386,
  uiPort: 3316,
  env: tools,
})
const {
  ORIGIN,
  answerTo,
  check,
  finish,
  fit,
  node,
  open,
  panel,
  readTool,
  runButton,
  shot,
  showControls,
  startFrom,
} = await import('./media-lib.mjs')

const STARTER = "Film a table's history"
const page = await open({ viewport: { width: 1600, height: 1000 } })

/**
 * A read of a graph or a run. A film takes long enough for the page's development server to
 * lose a connection to the engine now and then. Asking again is what the page does as well.
 */
async function graphTool(args) {
  for (let lost = 1; ; lost++)
    try {
      return await readTool(page, 'programmable_graph', args)
    } catch (error) {
      if (lost === 5) throw error
      const why = error.message.replace(/\s+/g, ' ').slice(0, 120)
      console.log(`lost read ${lost} of ${args.action}: ${why}`)
      await page.waitForTimeout(3000)
    }
}
const save = (name, value) =>
  writeFileSync(
    join(OUT, name),
    Buffer.isBuffer(value) ? value : JSON.stringify(value, null, 1),
  )

/** The whole graph in view, then closer around one block until its settings show. */
async function closeUp(id) {
  await fit(page)
  const block = node(page, id)
  const tier = block.locator('[data-zoom-tier]').first()
  for (let i = 0; i < 20; i++) {
    const box = await block.boundingBox()
    await page.mouse.move(box.x + box.width / 2, box.y + 8)
    if ((await tier.getAttribute('data-zoom-tier')) !== 'far') break
    await page.keyboard.down('Control')
    await page.mouse.wheel(0, -60)
    await page.keyboard.up('Control')
    await page.waitForTimeout(250)
  }
  await showControls(page, id)
}

/** Chooses `value` in a setting on a block, as a person does. */
async function choose(id, title, value) {
  await closeUp(id)
  const control = node(page, id).getByRole('combobox', { name: title })
  await control.scrollIntoViewIfNeeded()
  if ((await control.innerText()).trim() === value) return
  await control.click()
  await page.getByRole('option', { name: value, exact: true }).click()
  await page.waitForFunction(
    ([id, title, value]) =>
      document
        .querySelector(`.react-flow__node[data-id="${id}"]`)
        ?.querySelector(`[aria-label="${title}"]`)
        ?.textContent.trim() === value,
    [id, title, value],
  )
}

/** Types a number into a setting on a block. */
async function type(id, title, value) {
  await closeUp(id)
  const field = node(page, id).getByRole('textbox', { name: title })
  await field.fill(value)
  await field.press('Enter')
}

/** Presses Run and waits for the end, looking at the progress bar on the way. */
async function run(name) {
  await page.getByRole('tab', { name: 'Run' }).click()
  const started = await answerTo(
    page,
    (response) => response.url().endsWith('/program-runs'),
    () => runButton(page).click(),
  )
  check(
    `${name}: the run starts on a press, with nothing to approve`,
    started.status === 202 && Boolean(started.body.run_id),
    `${started.status} ${JSON.stringify(started.body).slice(0, 300)}`,
  )
  const began = Date.now()
  const seen = []
  for (;;) {
    const record = await graphTool({
      action: 'run_result',
      run_id: started.body.run_id,
    })
    const { progress, status } = record
    if (progress && progress.done !== seen.at(-1)?.done) {
      seen.push(progress)
      if (progress.nodeId === 'render' && progress.done > 0) {
        const bar = panel(page).getByRole('progressbar')
        if (!seen.shown && (await bar.count())) {
          seen.shown = await bar.first().getAttribute('aria-valuetext')
          await shot(page, `${name}-rendering`)
        }
      }
    }
    if (!['running', 'pending', 'interrupted'].includes(status))
      return { record, seen, seconds: (Date.now() - began) / 1000 }
    if (Date.now() - began > LONGEST_MS)
      throw new Error(`${name} is still ${status} after ${LONGEST_MS} ms`)
    await page.waitForTimeout(3000)
  }
}

const outputOf = (record, name) =>
  record.outputs.find((output) => output.name === name)?.value

/** An asset's bytes as the page's own session gets them. */
async function download(assetId, headers = {}) {
  const answer = await page.request.get(
    `${ORIGIN}/api/media/v1/assets/${encodeURIComponent(assetId)}`,
    { headers },
  )
  return {
    status: answer.status(),
    type: answer.headers()['content-type'],
    range: answer.headers()['content-range'],
    bytes: await answer.body(),
  }
}
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')

const EXTENSION = {
  'video/mp4': 'mp4',
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'application/json': 'json',
  'application/x-blender': 'blend',
  'model/gltf-binary': 'glb',
}

/** The film as it is on the page: plays, seeks, and shows a different picture later on. */
async function watch(name, film) {
  const video = panel(page).locator('video').first()
  await video.scrollIntoViewIfNeeded()
  const played = await video.evaluate(async (element) => {
    const settled = (event) =>
      new Promise((done, fail) => {
        element.addEventListener(event, done, { once: true })
        element.addEventListener('error', () => fail(element.error), {
          once: true,
        })
      })
    if (element.readyState < 2) {
      element.preload = 'auto'
      const ready = settled('loadeddata')
      element.load()
      await ready
    }
    element.muted = true
    await element.play()
    await new Promise((done) => setTimeout(done, 1500))
    element.pause()
    const advanced = element.currentTime
    const canvas = Object.assign(document.createElement('canvas'), {
      width: 160,
      height: 90,
    })
    const at = async (part) => {
      const moved = settled('seeked')
      element.currentTime = element.duration * part
      await moved
      const pen = canvas.getContext('2d', { willReadFrequently: true })
      pen.drawImage(element, 0, 0, 160, 90)
      return [...pen.getImageData(0, 0, 160, 90).data]
    }
    const early = await at(0.05)
    const late = await at(0.95)
    const difference =
      early.reduce((sum, value, i) => sum + Math.abs(value - late[i]), 0) /
      early.length
    return {
      advanced,
      difference,
      duration: element.duration,
      width: element.videoWidth,
      height: element.videoHeight,
    }
  })
  check(
    `${name}: the film plays, seeks and changes`,
    played.advanced > 0.5 && played.difference > 1,
    JSON.stringify(played),
  )
  check(
    `${name}: what plays is what the run says it made`,
    Math.abs(played.duration - film.durationS) < 0.2 &&
      played.width === film.width &&
      played.height === film.height,
    `${played.width}x${played.height} ${played.duration}s against ${film.width}x${film.height} ${film.durationS}s`,
  )
  await shot(page, `${name}-film`)
}

const inspectAt = (motion, tick) =>
  readTool(page, 'spatial_inspect', {
    action: 'inspect',
    worldId: motion.worldId,
    branchId: motion.branchId,
    subjectId: 'subject:film',
    recordingId: motion.recordingId,
    seekTimeline: 'tick',
    seekValue: tick,
  })

/** What each history has to say on its boards: who waited, and the receipt each task took. */
const SAYS = {
  'writes-s': { waits: ['C waits: A reads S'], took: '01:81 02:82 03:83' },
  'writes-t': { waits: [], took: '01:81 03:82 02:83' },
}
function told(scene) {
  const words = scene.marks.filter((mark) => mark.text)
  const took = words
    .map((mark) => [
      /^cell:receipts\/receipt:(\d+)\/rev:/.exec(mark.markId)?.[1],
      mark.text,
    ])
    .filter(([task]) => task)
    .sort(([, a], [, b]) => a - b)
  return {
    source: scene.source.kind,
    card: words.find((mark) => mark.markId === 'source:kind')?.text,
    waits: words
      .map((mark) => mark.text)
      .filter((text) => / waits: /.test(text)),
    took: took.map((pair) => pair.join(':')).join(' '),
  }
}

const films = {}

async function film(name) {
  const { record, seen, seconds } = await run(name)
  save(`${name}-run.json`, record)
  const receipt = await graphTool({
    action: 'run_receipt',
    run_id: record.run_id,
  })
  save(`${name}-receipt.json`, receipt)
  check(
    `${name}: the run finished`,
    record.status === 'finished',
    `${record.status} ${JSON.stringify(record.settlement ?? {}).slice(0, 400)}`,
  )
  if (record.status !== 'finished') {
    await shot(page, `${name}-failed`)
    return
  }
  const rendered = seen.filter((report) => report.nodeId === 'render')
  check(
    `${name}: the frames were counted while they were made`,
    rendered.length > 1 && Boolean(seen.shown),
    `${rendered.length} reports, shown as "${seen.shown}"`,
  )
  const made = outputOf(record, 'film')
  const motion = outputOf(record, 'motion')
  const artifact = outputOf(record, 'artifact')
  await watch(name, made)

  // Everything the film was made of, through the same address the page links to.
  const mp4 = await download(made.assetId)
  const digest = made.assetId.split('sha256:')[1]
  check(
    `${name}: the stored film is the one named by its digest`,
    mp4.type === 'video/mp4' && sha256(mp4.bytes) === digest,
  )
  save(`${name}.mp4`, mp4.bytes)
  const part = await download(made.assetId, { range: 'bytes=100-199' })
  check(
    `${name}: a player can ask for part of it`,
    part.status === 206 &&
      part.range === `bytes 100-199/${mp4.bytes.length}` &&
      part.bytes.equals(mp4.bytes.subarray(100, 200)),
    `${part.status} ${part.range}`,
  )
  const kept = []
  for (const source of made.sources) {
    const found = await download(source.assetId)
    const label = source.label.toLowerCase().replace(/[^a-z0-9]+/g, '-')
    const file = `${name}-${label}.${EXTENSION[source.mediaType] ?? 'bin'}`
    save(file, found.bytes)
    kept.push({ ...source, file, sha256: sha256(found.bytes) })
  }
  check(
    `${name}: it links an editable Blender file, its scene, recipe and contact sheet`,
    ['x-blender', 'json', 'png'].every((kind) =>
      kept.some((source) => source.mediaType.includes(kind)),
    ) && kept.every((source) => source.assetId.endsWith(source.sha256)),
    kept.map((source) => source.label).join(', '),
  )
  const read = (label) =>
    readFileSync(join(OUT, kept.find((source) => source.label === label).file))
  const says = told(JSON.parse(read('Film scene')))
  const glb = filmEnd(
    read('Boards as glTF, Y up'),
    JSON.parse(read('Film scene')),
    JSON.parse(read('Poses, frame by frame')),
  )
  check(`${name}: the glTF shows how the film ends`, glb.ok, glb.said)
  const expected = SAYS[name]
  check(
    `${name}: the boards say who waited, who took which receipt, and that it is a fixture`,
    says.source === 'fixture' &&
      says.card === 'fixture' &&
      (!expected ||
        (says.took === expected.took &&
          JSON.stringify(says.waits) === JSON.stringify(expected.waits))),
    JSON.stringify(says),
  )
  const slot = artifact.mediaSlots.film
  check(
    `${name}: the artifact holds the film and its sources`,
    slot?.assetId === made.assetId && artifact.sources?.length > 0,
    `${slot?.assetId} with ${artifact.sources?.length} sources`,
  )
  const middle = Math.round((motion.firstTick + motion.lastTick) / 2)
  const state = (await inspectAt(motion, middle)).state
  check(
    `${name}: the recording says where the boards were`,
    Object.keys(state?.parts ?? {}).length > 3 &&
      Object.keys(state?.cameras ?? {}).length === 1,
    `frame ${middle}: ${Object.keys(state?.parts ?? {}).length} boards and rows`,
  )
  films[name] = {
    runId: record.run_id,
    seconds,
    film: made,
    motion,
    artifactId: artifact.artifactId,
    sha256: digest,
    file: `${name}.mp4`,
    sources: kept,
    seek: { tick: middle, state },
  }
}

await startFrom(page, STARTER)
await page.waitForTimeout(1500)
await shot(page, 'graph')
await choose('render', 'Quality', QUALITY)
if (CLIP) {
  await type('render', 'From (s)', CLIP[0])
  await type('render', 'To (s)', CLIP[1])
}
for (const writes of CASES) {
  await choose('work', 'Migrate writes', writes)
  await film(`writes-${writes.toLowerCase()}`)
}

const names = Object.keys(films)
if (names.length === 0) {
  console.log('no film was made, so there is nothing to reopen')
  await finish()
}
if (names.length > 1)
  check(
    'another history made another film with the same graph',
    new Set(names.map((name) => films[name].sha256)).size === names.length,
    names.map((name) => films[name].sha256.slice(0, 12)).join(' '),
  )

// A crash, not a shutdown. What was kept is what is on the disk.
stack.killServer()
await stack.startServer()
await page.reload({ waitUntil: 'commit' })
await page.getByTestId('rf__wrapper').waitFor({ timeout: 120_000 })
for (const name of names) {
  const { film: made, seek, motion, runId, artifactId } = films[name]
  const again = await download(made.assetId)
  check(
    `${name}: after a crash the film is the same file`,
    again.status === 200 && sha256(again.bytes) === films[name].sha256,
  )
  const replay = (await inspectAt(motion, seek.tick)).state
  check(
    `${name}: after a crash the recording seeks to the same places`,
    JSON.stringify(replay) === JSON.stringify(seek.state),
  )
  const record = await graphTool({ action: 'run_result', run_id: runId })
  check(
    `${name}: after a crash the run still has its results`,
    record.status === 'finished' &&
      outputOf(record, 'film')?.assetId === made.assetId &&
      outputOf(record, 'artifact')?.artifactId === artifactId,
  )
}
await page.getByRole('tab', { name: 'Run' }).click()
await panel(page).locator('video').first().waitFor({ timeout: 60_000 })
check(
  'after a crash the page knows the run is over',
  await runButton(page)
    .waitFor({ timeout: 20_000 })
    .then(
      () => true,
      () => false,
    ),
)
await shot(page, 'after-a-crash')

// Stopped partway: the run says cancelled and nothing after the render starts.
if (process.env.FILM_CANCEL !== '0') {
  await choose('work', 'Migrate writes', 'P')
  await page.getByRole('tab', { name: 'Run' }).click()
  const doomed = await answerTo(
    page,
    (response) => response.url().endsWith('/program-runs'),
    () => runButton(page).click(),
  )
  const record = async () =>
    graphTool({ action: 'run_result', run_id: doomed.body.run_id })
  let now = await record()
  for (let i = 0; i < 400 && now.status === 'running'; i++) {
    if (now.progress?.nodeId === 'render' && now.progress.done >= 2) break
    await page.waitForTimeout(500)
    now = await record()
  }
  const asked = Date.now()
  await page.getByRole('button', { name: 'Cancel run' }).click()
  for (let i = 0; i < 240 && now.status === 'running'; i++) {
    await page.waitForTimeout(250)
    now = await record()
  }
  check(
    'a render stops when it is asked to',
    now.status === 'cancelled' && Date.now() - asked < 30_000,
    `${now.status} ${((Date.now() - asked) / 1000).toFixed(1)} s after the press`,
  )
  check(
    'and nothing after it ran',
    !outputOf(now, 'film') && !outputOf(now, 'artifact'),
  )
  await shot(page, 'cancelled')
}

// Without Blender the graph says so, on the block that needs it.
if (tools.THEOREM_BLENDER) {
  stack.killServer()
  tools.THEOREM_BLENDER = '/nonexistent/Blender'
  await stack.startServer()
  await page.reload({ waitUntil: 'commit' })
  await page.getByTestId('rf__wrapper').waitFor({ timeout: 120_000 })
  const { record } = await run('no-blender')
  check(
    'without Blender the run is refused by name and makes no film',
    record.status !== 'finished' &&
      JSON.stringify(record).includes('worker_missing') &&
      !outputOf(record, 'film'),
    `${record.status} ${JSON.stringify(record.settlement ?? {}).slice(0, 300)}`,
  )
  await panel(page)
    .getByText(/Blender/)
    .first()
    .waitFor({ timeout: 20_000 })
    .catch(() => {})
  check(
    'and the page says it is Blender that is missing',
    /Blender/.test(await panel(page).innerText()),
  )
  await shot(page, 'no-blender')
}

save('films.json', films)
console.log(`\nfilms and sources in ${OUT}`)
if (!process.env.FILM_KEEP) stack.finished()
await finish()
