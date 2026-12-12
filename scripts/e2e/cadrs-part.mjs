// A part opened in the CADrs app from its dossier, signed in on the local stack: a mounting
// plate goes on a new canvas through the real `patch` tool, CADrs opens on it in a window of
// its own, a fillet is added there the way a person adds one (Fillet, then the top face), and the save comes back to the
// part: the canvas's volume drops, and the part the server keeps has the CADrs document.
// Then the part's width changes on the canvas, and the fillet stays on the wider plate.
//
//   sh cadrs-app/build.sh                                       (the app, served at /cadrs)
//   E2E_SERVER_BIN=<rustyred-thg-server> bun run e2e:stack      (in another shell)
//   E2E_CHROMIUM=<a Chrome or Chromium> node scripts/e2e/cadrs-part.mjs
//
// The app is a Bevy canvas: its toolbar and the plate are clicked at their places on a
// 1440 x 900 page, with the press held over a frame (Bevy reads input once a frame).
import { join } from 'node:path'
import { SHOTS, check, finish, log, open } from './lib.mjs'

const PLATE = {
  script: `function(context is Context, definition) {
  fCuboid(context, makeId("plate"), {
    "corner1" : vector(0, 0, 0) * meter,
    "corner2" : vector(definition.width, definition.depth, definition.thickness)
  });
  fCylinder(context, makeId("bore"), {
    "bottomCenter" : vector(definition.width / 2, definition.depth / 2, -1 * millimeter),
    "topCenter" : vector(definition.width / 2, definition.depth / 2, definition.thickness + 1 * millimeter),
    "radius" : definition.bore / 2
  });
  opBoolean(context, makeId("cut"), {
    "tools" : qCreatedBy(makeId("bore"), EntityType.BODY),
    "targets" : qCreatedBy(makeId("plate"), EntityType.BODY),
    "operationType" : BooleanOperationType.SUBTRACTION
  });
}`,
  parameters: [
    { name: 'width', kind: 'length', value: 60, min: 20, max: 200 },
    { name: 'depth', kind: 'length', value: 40, min: 20, max: 200 },
    { name: 'thickness', kind: 'length', value: 6, min: 2, max: 40 },
    { name: 'bore', label: 'Bore', kind: 'length', value: 12, min: 2, max: 18 },
  ],
}

// Where things are on the CADrs page, in CSS pixels at 1440 x 900.
const FILLET = [260, 104]
const CONFIRM = [390, 174]
// On the plate's top face, near its front edge: the fillet takes the face's edges.
const TOP_FACE = [703, 543]

const session = await open('/')
const { context, page } = session

const press = async (target, [x, y]) => {
  await target.mouse.move(x, y)
  await target.waitForTimeout(250)
  await target.mouse.down()
  await target.waitForTimeout(120)
  await target.mouse.up()
  await target.waitForTimeout(300)
}
const readout = () => page.locator('[data-slot="part-dossier"] dl').innerText().catch(() => '')
const volume = async () => Number((/([\d.]+) cm³/.exec(await readout()) ?? [])[1])

const patchId = await page.evaluate(async (plate) => {
  const api = await import('/src/lib/patch/api.ts')
  const answer = await api.sendPatch({
    action: 'create',
    title: 'Mounting plate',
    patch: {
      id: 'cadrs-part',
      title: 'Mounting plate',
      nodes: [
        {
          id: 'plate',
          op: 'input',
          label: 'Mounting plate',
          params: { items: [{ kind: 'model/x-featurescript', body: { at: 'inline', value: plate } }] },
          ui: { x: 0, y: 0 },
        },
      ],
      wires: [],
    },
  })
  return answer.view?.patch?.id ?? answer.view?.id
}, PLATE)
check('a canvas holding the plate is made through the patch tool', Boolean(patchId), patchId)

await page.goto(`${new URL(page.url()).origin}/spaces?patch=${encodeURIComponent(patchId)}`)
const node = page.locator('.react-flow__node').first()
await node.waitFor({ timeout: 120_000 })
await page.waitForTimeout(8_000)
await node.click({ position: { x: 40, y: 40 } })
const button = page.locator('[data-slot="part-cadrs"]')
await button.waitFor()
for (let i = 0; i < 30 && !(await volume()); i++) await page.waitForTimeout(1_000)
const plain = await volume()
check('the plate is drawn and measured on the canvas', plain > 13 && plain < 14.5, `${plain} cm³`)

const opening = context.waitForEvent('page', { timeout: 30_000 })
await button.click()
const cad = await opening
let title = ''
for (let i = 0; i < 60 && !/Mounting plate/.test(title); i++) {
  await cad.waitForTimeout(1_000)
  title = await cad.title()
}
check('CADrs opens on the part, named after its node', /Mounting plate/.test(title), title)
const opened = new Promise((resolve) =>
  cad.on('console', (message) => {
    if (/opened document/.test(message.text())) resolve(message.text())
  }),
)
const said = await Promise.race([opened, cad.waitForTimeout(90_000).then(() => '')])
check('the app opens the part as a document', Boolean(said))
await cad.waitForTimeout(8_000)
await cad.screenshot({ path: join(SHOTS, 'cadrs-part-open.png') })

log("fillet the plate's top face in CADrs")
await press(cad, FILLET)
await cad.waitForTimeout(1_500)
await press(cad, TOP_FACE)
await cad.waitForTimeout(2_500)
await press(cad, CONFIRM)
await cad.waitForTimeout(4_000)
await cad.screenshot({ path: join(SHOTS, 'cadrs-part-fillet.png') })

let filleted = plain
for (let i = 0; i < 40 && filleted === plain; i++) {
  await page.waitForTimeout(1_500)
  filleted = await volume()
}
check('the save comes back: the canvas measures the filleted plate', filleted < plain, `${plain} -> ${filleted} cm³`)

const kept = await page.evaluate(async (id) => {
  const api = await import('/src/lib/patch/api.ts')
  const answer = await api.sendPatch({ action: 'get', patch_id: id })
  const patch = answer.view?.patch ?? answer.view
  return patch.nodes[0].params.items[0].body.value.cadrs ?? null
}, patchId)
check(
  'the part the server keeps holds the CADrs document with the fillet',
  Boolean(kept && /Fillet/.test(kept.document) && kept.step && !kept.problem),
)

log('widen the plate on the canvas')
await page.bringToFront()
const width = page.locator('[data-slot="part-dossier"] input').first()
await width.fill('80')
await width.press('Enter')
let wide = ''
for (let i = 0; i < 40 && !/80 ×/.test(wide); i++) {
  await page.waitForTimeout(1_500)
  wide = await readout()
}
const wider = await volume()
// A plain 80 mm plate is 18.5 cm³; the fillet takes a little off it.
check('the wider plate keeps the CADrs fillet', /80 ×/.test(wide) && wider > filleted && wider < 18.5, wide.replace(/\n/g, ' '))
await page.screenshot({ path: join(SHOTS, 'cadrs-part-canvas.png') })

await cad.close()
await finish(session)
