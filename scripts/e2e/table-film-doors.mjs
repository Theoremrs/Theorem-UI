// SOURCING: ./media-stack.mjs (a real engine over throwaway data), @modelcontextprotocol/client
// (a client that is not ours) and the two examples in Theorem's docs, run as they are.
//
// Anyone can film a history they already have, through MCP and through the `theorem`
// command: orders and shipments here, seven events, at postage-stamp size. Both start the
// same graph, follow it, and fetch the film and its sources. Then what goes wrong: a history
// that contradicts itself, one that claims a run it did not come from, a token that may
// only read, a stop, and a crash with the rest of the film made after it.
//
//   THEOREM_SERVER=<binary> THEOREM_JS_CELL=<worker> THEOREM=<the theorem command> \
//   THEOREM_BLENDER=<Blender> THEOREM_BLENDER_RESOURCES=<profile with Sverchok> \
//   THEOREM_FFMPEG=<ffmpeg> THEOREM_FFPROBE=<ffprobe> FILM_EXAMPLES=<docs folder> \
//   FILM_OUT=<folder> node scripts/e2e/table-film-doors.mjs
import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { join, resolve } from 'node:path'
import {
  Client,
  StreamableHTTPClientTransport,
} from '@modelcontextprotocol/client'
import { filmEnd } from './film-glb.mjs'
import { startStack, turnedAway } from './media-stack.mjs'

const OUT = resolve(process.env.FILM_OUT ?? 'film-doors-out')
const EXAMPLES = resolve(
  process.env.FILM_EXAMPLES ??
    '../Theorem/docs/plans/theorem-table-film/examples',
)
const COMMAND = resolve(process.env.THEOREM ?? 'theorem')
mkdirSync(OUT, { recursive: true })
const orders = () =>
  JSON.parse(readFileSync(join(EXAMPLES, 'orders.json'), 'utf8'))
const direction = {
  title: 'Orders and shipments',
  width: 320,
  height: 180,
  fps: 12,
  samples: 4,
}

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
const stack = await startStack({ name: 'film-doors', serverPort: 18389, env })
const { url, token } = stack.engine
// A second token of the same workspace that may only read.
const READER = `${token}-reader`
const GUEST = `${token}-guest`
const UNNAMED = `${token}-unnamed`
const NEIGHBOUR = `${token}-neighbour`
const scopes = 'tenant:media-standin|tenant:read|actor:film-doors'
env.RUSTY_RED_API_TOKENS = [
  `${token}=${scopes}|tenant:write|graph:read|graph:write`,
  `${READER}=${scopes}|graph:read`,
  // May change its own things, but not the graph.
  `${GUEST}=${scopes}|tenant:write|graph:read`,
  // Names nobody, so it acts as itself.
  `${UNNAMED}=tenant:media-standin|tenant:read|tenant:write|graph:read|graph:write`,
  // Another workspace on the same engine.
  `${NEIGHBOUR}=tenant:film-neighbour|tenant:read|tenant:write|graph:read|graph:write|actor:film-doors`,
].join(',')
stack.killServer()
await stack.startServer()

const failed = []
function check(name, passed, detail = '') {
  console.log(
    `${passed ? 'PASS' : 'FAIL'} ${name}${detail ? `  ${detail}` : ''}`,
  )
  if (!passed) failed.push(name)
}
const json = (value) => JSON.stringify(value)
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')
const pause = (ms) => new Promise((done) => setTimeout(done, ms))

// MCP, with a client Theorem did not write.
async function connect(bearer) {
  const client = new Client({ name: 'film-doors', version: '1' })
  const headers = { authorization: `Bearer ${bearer}` }
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${url}/mcp`), {
      requestInit: { headers },
    }),
  )
  return client
}
const call = async (client, name, args) => {
  const answer = await client.callTool({ name, arguments: args })
  return { refused: Boolean(answer.isError), ...answer.structuredContent }
}

// The command, bound to this engine by a config of its own.
const cliHome = join(stack.home, 'cli')
mkdirSync(cliHome)
const config = join(cliHome, 'theorem-cli.toml')
writeFileSync(
  config,
  `node = "hosted"\ntenant = "media-standin"\nserving_origin = "${url}"\ndata_dir = "${cliHome}/node"\n`,
)
const cliEnv = (bearer) => ({
  PATH: process.env.PATH,
  HOME: cliHome,
  TMPDIR: cliHome,
  THEOREM_CLI_CONFIG: config,
  THEOREM_DISABLE_KEYCHAIN: '1',
  THEOREM_TOKEN: bearer,
  THEOREM: COMMAND,
})
const cli = (args, bearer = token) => {
  const ran = spawnSync(COMMAND, args, {
    env: cliEnv(bearer),
    maxBuffer: 1 << 28,
  })
  return {
    code: ran.status,
    out: ran.stdout,
    said: `${ran.stdout}${ran.stderr}`.slice(0, 400),
    json: () => JSON.parse(ran.stdout.toString()),
  }
}
const pairs = (args) =>
  Object.entries(args).map(
    ([key, value]) =>
      `${key}=${typeof value === 'string' ? value : json(value)}`,
  )
const invoke = (args, bearer) =>
  cli(
    ['capabilities', 'invoke', 'table_film', '--json', ...pairs(args)],
    bearer,
  )

/** Runs an example as a person would and returns what it said. */
const example = (command, args, extra) =>
  new Promise((done) => {
    const child = spawn(command, args, { env: extra })
    let said = ''
    child.stdout.on('data', (part) => (said += part))
    child.stderr.on('data', (part) => (said += part))
    child.on('close', (code) => done({ code, said }))
  })

let mcp = await connect(token)

// Found by what it does, on both surfaces.
const found = await call(mcp, 'tool_search', {
  query: 'film a history of table rows as a video',
})
check(
  'MCP: a search for what it does finds table_film',
  json(found).includes('table_film'),
)
const described = await call(mcp, 'describe', { name: 'table_film' })
check(
  'MCP: its description carries the shape of a history',
  json(described).includes('theorem.table.events.v1'),
  json(described).slice(0, 160),
)
const listed = cli(['capabilities', 'search', 'film', '--json'])
check(
  'CLI: a search for film finds table_film',
  listed.code === 0 && listed.out.includes('table_film'),
  listed.code === 0 ? '' : listed.said,
)
const shape = cli(['capabilities', 'describe', 'table_film', '--json'])
check(
  'CLI: its description carries the shape of a history',
  shape.code === 0 && shape.out.includes('theorem.table.events.v1'),
  shape.code === 0 ? '' : shape.said,
)

// Each example, as it is in the documentation.
const EXPECTED = [
  'blender-film-with-its-sverchok-tree.blend',
  'boards-as-gltf-y-up.glb',
  'contact-sheet.png',
  'film.mp4',
  'film-scene.json',
  'poses-frame-by-frame.json',
  'sverchok-recipe.json',
]
const made = {}
async function door(name, command, args, extra) {
  const folder = join(OUT, name)
  const ran = await example(command, [...args, folder], extra)
  writeFileSync(join(OUT, `${name}.log`), ran.said)
  const missing = EXPECTED.filter((file) => !existsSync(join(folder, file)))
  check(
    `${name}: the example films the orders and fetches everything`,
    ran.code === 0 && missing.length === 0,
    ran.code === 0
      ? `${readdirSync(folder).length} files, missing ${missing}`
      : ran.said.slice(-500),
  )
  if (ran.code !== 0) return
  const status = JSON.parse(readFileSync(join(folder, 'status.json'), 'utf8'))
  const answer = status.result ?? status
  made[name] = { folder, ...answer }
  const probe = spawnSync(env.THEOREM_FFPROBE, [
    ...'-v error -count_frames -select_streams v -of json -show_entries'.split(
      ' ',
    ),
    'stream=codec_name,width,height,nb_read_frames',
    join(folder, 'film.mp4'),
  ])
  const [stream] = JSON.parse(probe.stdout.toString()).streams
  check(
    `${name}: the MP4 decodes to the frames that were asked for`,
    stream.codec_name === 'h264' &&
      stream.width === 320 &&
      stream.height === 180 &&
      Number(stream.nb_read_frames) === answer.film.frameCount,
    json(stream),
  )
  check(
    `${name}: every file is the one its id names`,
    answer.files.every((file) =>
      readdirSync(folder).some(
        (entry) =>
          `asset:sha256:${sha256(readFileSync(join(folder, entry)))}` ===
          file.assetId,
      ),
    ),
  )
  const file = (name) => readFileSync(join(folder, name))
  const glb = filmEnd(
    file('boards-as-gltf-y-up.glb'),
    JSON.parse(file('film-scene.json')),
    JSON.parse(file('poses-frame-by-frame.json')),
  )
  check(`${name}: the glTF shows how the film ends`, glb.ok, glb.said)
  const { scene, boards, render, film } = answer.receipts
  check(
    `${name}: the receipts say what was drawn and that it was a fixture`,
    scene.sourceCheck === 'fixture' &&
      boards.shapes.count > 5 &&
      Boolean(render.frameKeysDigest && render.sverchok) &&
      render.sceneCheck === 'as_composed' &&
      render.shapesCheck === 'as_composed' &&
      film.decoded.framesDecoded === answer.film.frameCount,
    json({ ...render, engine: undefined }).slice(0, 300),
  )
}
await door('mcp', process.execPath, [join(EXAMPLES, 'film-with-mcp.mjs')], {
  PATH: process.env.PATH,
  THEOREM_MCP_URL: `${url}/mcp`,
  THEOREM_API_TOKEN: token,
})
await door(
  'cli',
  '/bin/sh',
  [join(EXAMPLES, 'film-with-cli.sh')],
  cliEnv(token),
)
if (made.mcp && made.cli)
  check(
    'both surfaces ran one graph: the second drew no frame again',
    made.mcp.programId === made.cli.programId &&
      made.mcp.runId !== made.cli.runId &&
      made.cli.receipts.render.reusedFrames ===
        made.cli.receipts.render.frames &&
      made.mcp.receipts.render.frameKeysDigest ===
        made.cli.receipts.render.frameKeysDigest,
    `${made.cli.receipts.render.reusedFrames} of ${made.cli.receipts.render.frames} reused`,
  )

// What goes wrong, said the same way on both.
async function refusedAlike(name, args, code, words, exit, bearer = token) {
  const client = bearer === token ? mcp : await connect(bearer)
  const over = await call(client, 'table_film', args)
  const typed = invoke(args, bearer)
  const answer = typed.json()
  check(
    name,
    over.refused &&
      over.error === code &&
      over.message.includes(words) &&
      typed.code === exit &&
      answer.refusal.code === code &&
      answer.refusal.message.includes(words),
    `MCP ${over.error}: ${over.message} | CLI exit ${typed.code} ${answer.refusal?.code}`,
  )
}
const broken = orders()
broken.events[4].tableId = 'nowhere'
await refusedAlike(
  'a history that contradicts itself is refused, naming the place',
  { events: broken },
  'scene_invalid',
  'nowhere',
  1,
)
await refusedAlike(
  'a picture size it cannot make is refused',
  { events: orders(), direction: { width: 9 } },
  'scene_invalid',
  'width',
  1,
)
const claimed = orders()
claimed.source = {
  kind: 'recorded',
  label: 'Front desk',
  runId: 'program-run:sha256:0',
}
await refusedAlike(
  'a history that names a run nobody has is refused',
  { events: claimed },
  'source_not_found',
  'no such run',
  4,
)
await refusedAlike(
  'a part of the film that has no frame is refused',
  { events: orders(), startS: 10, endS: 5 },
  'table_film_request_invalid',
  'No frame lies between',
  1,
)
await refusedAlike(
  'a run nobody has cannot be gone on with',
  { action: 'resume', runId: 'program-run:sha256:0' },
  'program_run_not_found',
  'program-run:sha256:0',
  4,
)
for (const [args, act] of [
  [{ events: orders() }, 'Starting'],
  [{ action: 'cancel', runId: made.mcp?.runId ?? 'none' }, 'Stopping'],
  [{ action: 'resume', runId: made.mcp?.runId ?? 'none' }, 'Going on with'],
])
  await refusedAlike(
    `a token without graph:write is refused: ${act.toLowerCase()} a film`,
    args,
    'graph_write_scope_required',
    `${act} a film requires graph:write`,
    3,
    GUEST,
  )
const guestStop = await call(await connect(GUEST), 'programmable_graph_apply', {
  action: 'cancel_run',
  run_id: made.mcp?.runId ?? 'none',
})
check(
  'MCP: nor may it stop one through the tool for any graph',
  guestStop.error === 'graph_write_scope_required',
  json(guestStop).slice(0, 200),
)

// A token that names nobody, on both: the same request under one key is one run.
const twice = { events: orders(), direction: { width: 9 } }
const unnamed = await connect(UNNAMED)
const asItself = [
  (await call(unnamed, 'table_film', twice)).error,
  invoke(twice, UNNAMED).json().refusal?.code,
]
check(
  'a token that names no actor is heard on both, and refused only for the request',
  asItself.every((code) => code === 'scene_invalid'),
  asItself.join(' '),
)

// Somebody else on the same engine, who has the run's id.
if (made.mcp) {
  const { runId } = made.mcp
  const seen = async (client) => {
    const film = await call(client, 'table_film', { action: 'status', runId })
    const log = await call(client, 'programmable_graph', {
      action: 'events_after_cursor',
      run_id: runId,
      after_sequence: 0,
    })
    const run = await call(client, 'harness_run', { run_id: runId })
    // Our own answers are long, so they come as a handle to the rest.
    return {
      parts: [
        film.status === 'finished',
        Boolean(log.fetch_handle || log.result?.events?.length),
        Boolean(run.fetch_handle || run.found),
      ],
      words: json([film, log, run]).includes('Oak table'),
    }
  }
  const [own, theirs] = [await seen(mcp), await seen(await connect(NEIGHBOUR))]
  check(
    'another workspace reads nothing of a film, whichever tool it asks',
    own.parts.every(Boolean) && !theirs.parts.some(Boolean) && !theirs.words,
    `ours ${json(own)} theirs ${json(theirs)}`,
  )
}
const reading = await call(await connect(READER), 'table_film', {
  action: 'status',
  runId: made.mcp?.runId ?? 'none',
})
check(
  'MCP: a token with graph:read alone may read a film',
  reading.status === 'finished',
  json(reading).slice(0, 200),
)
const watching = { action: 'status', runId: made.mcp?.runId ?? 'none' }
const guest = invoke(watching, GUEST)
check(
  'CLI: a token without graph:write may read a film',
  guest.code === 0 && guest.json().result.status === 'finished',
  guest.said.slice(0, 200),
)
// The route under every command asks for tenant:write before it asks what the call is.
const reader = invoke(watching, READER)
check(
  'CLI: a token without tenant:write is refused, and told so',
  reader.code === 3 && reader.said.includes('chat_scope_required'),
  reader.said,
)
const gone = cli(['artifacts', 'get', `asset:sha256:${'0'.repeat(64)}`])
check('CLI: a file nobody has is not found', gone.code === 4, gone.said)
const absent = await mcp
  .readResource({ uri: `theorem-media://asset:sha256:${'0'.repeat(64)}` })
  .then(
    () => 'answered',
    (error) => error.message,
  )
check(
  'MCP: a file nobody has is not found',
  absent.includes('has no file'),
  absent,
)

// Whose word "recorded" is.
const wait = async (runId, until = (now) => now.status !== 'running') => {
  for (let i = 0; i < 600; i++) {
    const now = await call(mcp, 'table_film', { action: 'status', runId })
    if (until(now) || !['running', undefined].includes(now.status)) return now
    await pause(500)
  }
  throw new Error(`${runId} is still running`)
}
const recordedBy = (runId) => ({
  ...orders(),
  source: { kind: 'recorded', label: 'Front desk', runId },
})
if (made.mcp)
  await refusedAlike(
    'a film of an invented history does not make it a recorded one',
    { events: recordedBy(made.mcp.runId) },
    'source_mismatch',
    'did not record it',
    1,
  )
// A graph whose own code writes the history down is a run that recorded it.
// A whole graph is over what one MCP reply holds, so it comes through the command.
const fork = cli([
  'capabilities',
  'invoke',
  'programmable_graph',
  '--json',
  ...pairs({
    action: 'gallery_fork',
    parent_program_id: "Film a table's history",
    name: 'Keep the order book',
  }),
])
const { program: recorder } = fork.json().result.result
const cell = recorder.nodes.find((node) => node.id === 'history')
Object.assign(recorder, {
  nodes: [{ ...cell, inputs: [] }],
  edges: [],
  metadata: {
    code_nodes: {
      history: {
        runtime: 'quick_js',
        source: `return ${json(recordedBy(undefined))};`,
      },
    },
  },
})
const kept = await call(mcp, 'programmable_graph_apply', {
  action: 'run',
  program: recorder,
})
const { runId: checkedRun, ...notStarted } = await call(mcp, 'table_film', {
  events: recordedBy(kept.result?.run_id),
  direction,
  quality: 'draft',
  startS: 20,
  endS: 20.25,
})
const checked = checkedRun ? await wait(checkedRun) : notStarted
check(
  'a history a run did record is filmed as checked',
  checked.status === 'finished' &&
    checked.receipts.scene.sourceCheck === 'matches_run' &&
    checked.receipts.scene.sourceKind === 'recorded',
  `${checked.status} ${json(checked.failure ?? checked.error)} ${checked.receipts?.scene?.sourceCheck} ${json(kept.refusal ?? null)}`,
)

// Stopped from the command, watched over MCP.
const drawing = (now) =>
  now.progress?.nodeId === 'render' && now.progress.done >= 3
const long = {
  events: orders(),
  direction,
  quality: 'draft',
  idempotencyKey: 'stop',
}
const doomed = invoke(long).json().result
await wait(doomed.runId, drawing)
const asked = invoke({ action: 'cancel', runId: doomed.runId }).json()
const stopped = await wait(doomed.runId)
check(
  'a film started and stopped from the command reads as cancelled over MCP',
  asked.result.cancelRequested === true &&
    stopped.status === 'cancelled' &&
    stopped.failure.block === 'render' &&
    stopped.film === null,
  `${stopped.status} ${json(stopped.failure)}`,
)

// Blender dies in the middle, and the engine lives. The run says so, and another one of the
// same film goes on from the frames that were done.
const fell = await call(mcp, 'table_film', {
  ...long,
  startS: 6,
  endS: 9,
  idempotencyKey: 'blender',
})
await wait(fell.runId, drawing)
const worker = readdirSync(stack.home, { recursive: true })
  .filter((path) => path.endsWith('worker.pid'))
  .map((path) => join(stack.home, path))
  .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0]
process.kill(Number(readFileSync(worker, 'utf8')), 'SIGKILL')
const broke = await wait(fell.runId)
const { runId: afresh } = await call(mcp, 'table_film', {
  ...long,
  startS: 6,
  endS: 9,
  idempotencyKey: 'blender again',
})
const mended = await wait(afresh)
check(
  'when Blender dies the run says so, and the next one keeps its frames',
  broke.status === 'refused' &&
    broke.failure.code === 'worker_failed' &&
    broke.failure.block === 'render' &&
    broke.failure.message.includes('killed by signal 9') &&
    broke.film === null &&
    mended.status === 'finished' &&
    mended.receipts.render.reusedFrames >= 3,
  `${broke.status} ${json(broke.failure)}, then ${mended.status} with ${mended.receipts?.render?.reusedFrames} of ${mended.receipts?.render?.frames} frames kept`,
)

// The engine dies in the middle. The same run goes on from the frames it had.
const interrupted = await call(mcp, 'table_film', {
  ...long,
  startS: 0,
  endS: 6,
  idempotencyKey: 'crash',
})
await wait(interrupted.runId, drawing)
stack.killServer()
await stack.startServer()
// It answers 503 "recovering" until its store is open again.
for (let tries = 0; ; tries++) {
  try {
    mcp = await connect(token)
    break
  } catch (error) {
    if (tries > 120 || !/recover/.test(error.message)) throw error
    await pause(500)
  }
}
const left = await call(mcp, 'table_film', {
  action: 'status',
  runId: interrupted.runId,
})
const resumed = invoke({ action: 'resume', runId: interrupted.runId }).json()
const whole = await wait(interrupted.runId)
check(
  'after a crash the command goes on with the same run',
  left.status === 'interrupted' &&
    resumed.result?.runId === interrupted.runId &&
    whole.status === 'finished' &&
    whole.receipts.render.reusedFrames >= 3,
  `${left.status}, then ${whole.status} with ${whole.receipts?.render?.reusedFrames} of ${whole.receipts?.render?.frames} frames kept ${json(resumed.refusal ?? null)}`,
)
writeFileSync(
  join(OUT, 'summary.json'),
  json({ made, stopped, broke, mended, whole }),
)

console.log(
  `the engine asked for, and was refused: ${[...turnedAway].join(' ') || 'nothing'}`,
)
console.log(failed.length ? `FAILED: ${failed.join('; ')}` : 'All passed')
stack.finished()
process.exit(failed.length ? 1 : 0)
