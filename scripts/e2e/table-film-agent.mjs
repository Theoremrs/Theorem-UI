// SOURCING: ./media-stack.mjs (a real engine over throwaway data), node:crypto, and the
// ffmpeg the engine itself is given.
//
// An agent films a table's history with no page: it finds the starter through the native
// tools, starts it, and follows the run. Then it edits the graph the way an agent would,
// with a block on the scene's wire that moves the camera and one on the recipe's that
// makes the frames wider, and only that changes. Last, the first graph is started on an
// engine that has never seen it: what was drawn repeats exactly, the pixels to a rounding
// step.
//
//   THEOREM_SERVER=<binary> THEOREM_JS_CELL=<worker> \
//   THEOREM_BLENDER=<Blender> THEOREM_BLENDER_RESOURCES=<profile with Sverchok> \
//   THEOREM_FFMPEG=<ffmpeg> THEOREM_FFPROBE=<ffprobe> \
//   FILM_OUT=<folder> [FILM_CLIP=20-22] node scripts/e2e/table-film-agent.mjs
import { spawnSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { startStack } from './media-stack.mjs'

const OUT = resolve(process.env.FILM_OUT ?? 'film-agent-out')
const [FROM, TO] = (process.env.FILM_CLIP ?? '20-22').split('-').map(Number)
mkdirSync(OUT, { recursive: true })

const env = Object.fromEntries(
  [
    'THEOREM_JS_CELL',
    'THEOREM_BLENDER',
    'THEOREM_BLENDER_RESOURCES',
    'THEOREM_FFMPEG',
    'THEOREM_FFPROBE',
    'THEOREM_NATIVE_CACHE',
  ].flatMap((name) => (process.env[name] ? [[name, process.env[name]]] : [])),
)
const stack = await startStack({ name: 'film-agent', serverPort: 18387, env })
const { url, token } = stack.engine

const failed = []
function check(name, passed, detail = '') {
  console.log(
    `${passed ? 'PASS' : 'FAIL'} ${name}${detail ? `  ${detail}` : ''}`,
  )
  if (!passed) failed.push(name)
}
const save = (name, value) =>
  writeFileSync(
    join(OUT, name),
    Buffer.isBuffer(value) ? value : JSON.stringify(value, null, 1),
  )
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

// The native routes, with a token of the agent's own.
let csrf
async function post(path, body) {
  const send = () =>
    fetch(`${url}${path}`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
        'x-csrf-token': csrf,
        'idempotency-key': randomUUID(),
      },
      body: JSON.stringify(body),
    })
  const answer = await send()
  return { status: answer.status, body: await answer.json() }
}
async function signIn() {
  const answer = await fetch(`${url}/api/chat/v1/bootstrap`, {
    headers: { authorization: `Bearer ${token}` },
  })
  csrf = (await answer.json()).csrfToken
}
async function tool(name, args) {
  const call = async (called, body) =>
    (await post(`/api/environment/v1/tools/${called}/call`, body)).body
  const answer = await call(name, args)
  let result = answer.result
  if (result?.spilled) {
    let text = ''
    for (let offset = 0; offset !== null && offset !== undefined;) {
      const { result: part } = await call('tool_result_fetch', {
        fetch_handle: result.fetch_handle,
        offset,
      })
      text += part.content ?? part.text ?? part.body ?? ''
      offset = part.next_offset
    }
    result = JSON.parse(text)
  }
  if (result === undefined)
    throw new Error(`${name} ${args.action}: ${JSON.stringify(answer)}`)
  return result?.result ?? result
}
const graph = (args) => tool('programmable_graph', args)

const outputOf = (record, name) =>
  record.outputs.find((output) => output.name === name)?.value

/** Starts a graph and follows it to its end. */
async function run(name, program) {
  save(`${name}-graph.json`, program)
  const started = await post('/api/environment/v1/program-runs', {
    program,
    options: { invocation_id: randomUUID() },
  })
  if (started.status !== 202)
    throw new Error(`${name} did not start: ${JSON.stringify(started.body)}`)
  const run_id = started.body.run_id
  let record
  do {
    await new Promise((again) => setTimeout(again, 2000))
    record = await graph({ action: 'run_result', run_id })
  } while (['running', 'pending', 'interrupted'].includes(record.status))
  save(`${name}-run.json`, record)
  return { run_id, record }
}

/** A run that has to end in a film. */
async function film(name, program) {
  const { run_id, record } = await run(name, program)
  const receipt = await graph({ action: 'run_receipt', run_id })
  save(`${name}-receipt.json`, receipt)
  check(
    `${name}: an agent's run finishes with a film and an artifact`,
    record.status === 'finished' &&
      Boolean(outputOf(record, 'film') && outputOf(record, 'artifact')),
    `${record.status} ${JSON.stringify(record.settlement ?? {}).slice(0, 300)}`,
  )
  if (record.status !== 'finished') return finish()
  const made = outputOf(record, 'film')
  const answer = await fetch(`${url}${made.contentUrl}`, {
    headers: { authorization: `Bearer ${token}` },
  })
  const bytes = Buffer.from(await answer.arrayBuffer())
  check(
    `${name}: the stored film is the one named by its digest`,
    made.assetId.endsWith(createHash('sha256').update(bytes).digest('hex')),
  )
  save(`${name}.mp4`, bytes)
  const of = (node) =>
    receipt.runtime_receipts?.[node] ??
    receipt.receipt?.runtime_receipts?.[node]
  return {
    file: join(OUT, `${name}.mp4`),
    film: made,
    motion: outputOf(record, 'motion'),
    scene: of('scene'),
    boards: of('boards'),
    render: of('render'),
    encoded: of('film'),
    recorded: of('motion'),
  }
}

/** Where everything was at one frame, from the recording. */
const at = async (motion, tick) =>
  (
    await tool('spatial_inspect', {
      action: 'inspect',
      worldId: motion.worldId,
      branchId: motion.branchId,
      subjectId: 'subject:film',
      recordingId: motion.recordingId,
      seekTimeline: 'tick',
      seekValue: tick,
    })
  ).state

/** The lowest likeness of any frame of two films, in decibels: 48 is one step in 255. */
function likeness(a, b) {
  const ran = spawnSync(
    env.THEOREM_FFMPEG ?? 'ffmpeg',
    ['-hide_banner', '-i', a, '-i', b, '-lavfi', 'psnr', '-f', 'null', '-'],
    { encoding: 'utf8' },
  )
  const said = /PSNR .* min:(\S+)/.exec(ran.stderr)?.[1]
  return said === 'inf' ? Infinity : Number(said)
}

/** The frames an engine drew for the first film, by the name both give them. */
function drawn(home) {
  const tenants = join(stack.home, home, '.theorem/compute/tenants')
  const [tenant] = readdirSync(tenants)
  const frames = join(tenants, tenant, 'film/frames')
  return { frames, names: readdirSync(frames) }
}

/**
 * How far two engines' drawings of one film are apart, frame by frame: the most any value of
 * a pixel differs, and how many pixels have one that differs by more than a rounding step.
 */
function drawnApart(a, b, pixels) {
  const name = a.names.find((each) => b.names.includes(each))
  const input = ({ frames }) => {
    const folder = join(frames, name, 'frames')
    const start = /(\d+)\.png$/.exec(readdirSync(folder).sort()[0])[1]
    return ['-start_number', start, '-i', join(folder, 'frame_%05d.png')]
  }
  const { stdout } = spawnSync(
    env.THEOREM_FFMPEG ?? 'ffmpeg',
    [
      ...['-v', 'error', ...input(a), ...input(b), '-lavfi'],
      '[0]format=gbrp[a];[1]format=gbrp[b];[a][b]blend=all_mode=difference',
      ...['-f', 'rawvideo', '-pix_fmt', 'gbrp', '-'],
    ],
    { maxBuffer: 1 << 30 },
  )
  const frames = []
  for (let from = 0; from < stdout.length; from += pixels * 3) {
    let most = 0
    let over = 0
    for (let at = from; at < from + pixels; at++) {
      const value = Math.max(
        stdout[at],
        stdout[at + pixels],
        stdout[at + pixels * 2],
      )
      if (value > most) most = value
      if (value > 1) over++
    }
    frames.push({ most, over })
  }
  return frames
}

/** Puts a block of code on a wire: it reads what passed there and sends on what it returns. */
function between(program, edgeId, id, title, source) {
  const edge = program.edges.find((candidate) => candidate.id === edgeId)
  const from = program.nodes.find((node) => node.id === edge.from_node)
  const shape = from.outputs.find((port) => port.id === edge.from_port)
  const cell = structuredClone(program.nodes.find(({ id }) => id === 'history'))
  cell.id = id
  cell.contract.name = title
  cell.inputs = [{ ...cell.inputs[0], id: 'passing', shape_id: shape.shape_id }]
  cell.outputs = [
    { ...cell.outputs[0], id: 'output', shape_id: shape.shape_id },
  ]
  program.nodes.push(cell)
  const onward = { ...edge, id: `${id}-on`, from_node: id }
  onward.from_port = 'output'
  Object.assign(edge, { to_node: id, to_port: 'passing' })
  program.edges.push(onward)
  program.metadata.code_nodes[id] = { runtime: 'quick_js', source }
}

function finish() {
  console.log(failed.length ? `FAILED: ${failed.join('; ')}` : 'All passed')
  console.log(`films and receipts in ${OUT}`)
  stack.finished()
  process.exit(failed.length ? 1 : 0)
}

await signIn()
const { programs } = await graph({ action: 'starters' })
const starter = programs.find(
  (program) => program.metadata.template_kind === 'table_film',
)
check('an agent finds the starter by what it is', Boolean(starter))
const { program } = await graph({
  action: 'gallery_fork',
  parent_program_id: starter.name,
  name: 'Filmed by an agent',
  intent: 'Film the admission history without a page.',
})
const render = program.nodes.find((node) => node.id === 'render')
Object.assign(render.parameters, { quality: 'draft', startS: FROM, endS: TO })

const first = await film('first', program)
check(
  'the frames are the ones that were asked for',
  first.film.frameCount === Math.round((TO - FROM) * first.film.fps),
  `${first.film.frameCount} frames`,
)

// The same graph again on the same engine: nothing is drawn twice.
const again = await film('again', program)
check(
  'the same graph draws no frame twice',
  again.render.reusedFrames === again.render.frames &&
    again.film.assetId === first.film.assetId,
  `${again.render.reusedFrames} of ${again.render.frames} reused`,
)

// Two edits, each on the wire that carries the thing it changes.
const edited = structuredClone(program)
between(
  edited,
  'scene-render',
  'camera',
  'Step back and to the left',
  `const scene = input.passing;
for (const track of scene.tracks)
  if (track.target === scene.camera.cameraId && track.channel === "translation")
    for (const key of track.keys) { key.value[0] -= 0.4; key.value[1] -= 0.9; }
return scene;`,
)
between(
  edited,
  'scene-boards',
  'frames',
  'Wider frames',
  `const recipe = input.passing;
recipe.nodes["frame width"].sockets.float_.float.value = 0.1;
return recipe;`,
)
const change = await film('edited', edited)
const changed = Object.keys(change.boards.shapes).filter(
  (part) => change.boards.shapes[part] !== first.boards.shapes[part],
)
check(
  'an edited socket changes the shapes it feeds and no other',
  changed.length > 0 &&
    changed.length < Object.keys(first.boards.shapes).length &&
    changed.every((part) => part.endsWith('frame')),
  `${changed.join(', ')} of ${Object.keys(first.boards.shapes).length} parts`,
)
const tick = Math.round(FROM * first.film.fps) + 5
const [before, after] = [
  await at(first.motion, tick),
  await at(change.motion, tick),
]
const eye = (state) => Object.values(state.cameras)[0].translationM
const moved = eye(after).map((value, axis) => value - eye(before)[axis])
check(
  'an edited camera moves in the recording by what was asked, and the boards stay',
  Math.abs(moved[0] + 0.4) < 1e-4 &&
    Math.abs(moved[1] + 0.9) < 1e-4 &&
    Math.abs(moved[2]) < 1e-4 &&
    same(before.parts, after.parts),
  moved.map((value) => value.toFixed(5)).join(' '),
)
const apart = likeness(first.file, change.file)
check('and the picture changes', apart < 30, `${apart} dB`)
check(
  'the receipts tell edited shapes from composed ones',
  first.render.shapesCheck === 'as_composed' &&
    change.render.shapesCheck === 'changed' &&
    change.render.sceneCheck === 'as_composed',
  `${first.render.shapesCheck}, then ${change.render.shapesCheck}`,
)

// What a scene says is not edited on its wire: here, that the history is a fixture.
const retold = structuredClone(program)
between(
  retold,
  'scene-render',
  'retell',
  'Take the card off the wall',
  `const scene = input.passing;
const marks = scene.marks.length;
scene.marks = scene.marks.filter((mark) => mark.boardId !== "card:source");
if (scene.marks.length === marks) throw new Error("no card was found");
return scene;`,
)
const { record: refused } = await run('retold', retold)
check(
  'a film of a fixture that no longer says so is refused',
  refused.status === 'refused' &&
    JSON.stringify(refused.settlement).includes('source_changed'),
  `${refused.status} ${JSON.stringify(refused.settlement).slice(0, 300)}`,
)

// An engine that has never seen any of it: no store, no films, no frames.
stack.killServer()
for (const [name, folder] of [
  ['RUSTY_RED_DATA_DIR', 'data-2'],
  ['HOME', 'home-2'],
  ['TMPDIR', 'tmp-2'],
]) {
  env[name] = join(stack.home, folder)
  mkdirSync(env[name])
}
await stack.startServer()
await signIn()
const cold = await film('cold', program)
check(
  'a new engine draws the same film from the same graph',
  same(cold.boards.shapes, first.boards.shapes) &&
    ['sceneDigest', 'geometryDigest', 'frameKeysDigest'].every(
      (name) => cold.render[name] && cold.render[name] === first.render[name],
    ) &&
    cold.scene.recipeDigest === first.scene.recipeDigest &&
    cold.render.reusedFrames === 0,
  `scene ${cold.render.sceneDigest.slice(7, 19)}, frames ${cold.render.frameKeysDigest?.slice(7, 19)}, ${cold.render.reusedFrames} reused`,
)
// The frames, not the films: an encoder makes more of a rounding step than there is.
// Blender draws with general GPU code until the code for this scene is ready, which can take
// longer than the first frame. The two differ in a few pixels, by up to 9 of 255 when measured.
const pixels = cold.film.width * cold.film.height
const frames = drawnApart(drawn('home'), drawn('home-2'), pixels)
const further = frames.filter(({ most, over }, at) =>
  at === 0 ? most > 16 || over > pixels / 1000 : most > 1,
)
check(
  'and no value of any pixel is more than one step of 255 away, but for a few in the first frame',
  frames.length === cold.render.frames && further.length === 0,
  `${frames.length} frames, ${pixels} pixels: ${JSON.stringify(frames.map(({ most, over }, at) => ({ at, most, over })).filter(({ at, most }) => at === 0 || most > 1))}`,
)
check(
  'and its recording says the same places',
  same((await at(cold.motion, tick)).parts, before.parts),
)
save('summary.json', {
  first,
  again,
  change,
  cold,
  changed,
  moved,
  apart,
  drawnApart: frames,
})
finish()
