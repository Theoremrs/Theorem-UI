// SOURCING: node's fetch against the UI's own origin, so every call takes the proxy,
// the session and the CSRF check a page's does.
//
// The program Studio's scripts bind: the engine's own QuickJS case
// (`authored_quick_js_runs_through_durable_code_mode`, crates/api/src/programmable_graph.rs):
// `input.value + tweak.increment`, so 40 and 2 answer 42.
export const ORIGIN = process.env.UI_ORIGIN ?? 'http://127.0.0.1:3391'

export async function session(origin = ORIGIN) {
  const jar = new Map()
  const send = async (path, init = {}) => {
    const answer = await fetch(new URL(path, origin), {
      ...init,
      headers: {
        origin,
        cookie: [...jar].map(([name, value]) => `${name}=${value}`).join('; '),
        ...init.headers,
      },
    })
    for (const cookie of answer.headers.getSetCookie()) {
      const [pair] = cookie.split(';')
      jar.set(pair.slice(0, pair.indexOf('=')), pair.slice(pair.indexOf('=') + 1))
    }
    return answer
  }
  const boot = await (await send('/api/chat/v1/bootstrap')).json()
  const post = async (path, body, key = crypto.randomUUID()) => {
    const answer = await send(path, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-csrf-token': boot.csrfToken,
        'idempotency-key': key,
      },
      body: JSON.stringify(body),
    })
    const text = await answer.text()
    let value
    try {
      value = JSON.parse(text)
    } catch {
      value = text
    }
    return { status: answer.status, value }
  }
  const invoke = async (name, args) => {
    const { status, value } = await post(`/api/environment/v1/tools/${name}/call`, args)
    const result = value.result ?? value.structuredContent ?? value
    if (status >= 400 || value.ok === false)
      throw new Error(`${name} ${args.action ?? ''}: ${status} ${JSON.stringify(result).slice(0, 600)}`)
    return result
  }
  const inner = (result) => result?.result ?? result
  /** Calls a native tool, reading a long answer back in its pages, as lib/theorem/native.ts does. */
  const tool = async (name, args) => {
    let result = await invoke(name, args)
    if (result?.spilled) {
      let text = ''
      for (let offset = 0; offset !== null && offset !== undefined; ) {
        const page = inner(await invoke('tool_result_fetch', { fetch_handle: result.fetch_handle, offset }))
        text += page.content ?? page.text ?? page.body ?? ''
        offset = page.next_offset
      }
      result = JSON.parse(text)
    }
    if (result?.ok === false)
      throw new Error(`${name} ${args.action ?? ''}: ${JSON.stringify(result).slice(0, 600)}`)
    return inner(result)
  }
  return { send, post, tool }
}

const graph = (at, args) => at.tool('programmable_graph', args)

/**
 * The engine's QuickJS case as a saved program: its record and content ids. With `more`,
 * that many copies of its node stand around it, for a graph with a lot on it.
 */
export async function saveQuickProgram(at, name = `quick ${Date.now().toString(36)}`, more = 0) {
  const { program } = await graph(at, { action: 'blank' })
  const { catalog } = await graph(at, { action: 'catalog' })
  const entry = catalog.entries.find((one) => one.id === 'theorem.code.quickjs')
  if (!entry) throw new Error('the engine offers no theorem.code.quickjs')
  Object.assign(program, { name, intent: 'Add an increment to a value', authority: 'advisory' })
  program.nodes = [
    {
      id: 'quick',
      block_id: entry.id,
      contract: entry.contract,
      inputs: entry.input_ports,
      outputs: entry.output_ports,
      bypassed: false,
      muted: false,
      kind: 'stochastic',
      affordance_id: entry.id,
    },
  ]
  const place = { quick: { x: 240, y: 160 } }
  for (let n = 0; n < more; n++) {
    program.nodes.push({ ...program.nodes[0], id: `copy${n}` })
    place[`copy${n}`] = { x: 240 + ((n + 1) % 12) * 260, y: 160 + Math.floor((n + 1) / 12) * 130 }
  }
  program.edges = []
  const code = { runtime: 'quick_js', source: 'return { value: input.value + tweak.increment };' }
  program.metadata = { ...program.metadata, code_nodes: Object.fromEntries(program.nodes.map(({ id }) => [id, code])) }
  const saved = await at.tool('programmable_graph_apply', {
    action: 'save',
    program,
    layout: { nodes: place },
  })
  return { program, nodeId: saved.node_id, contentId: saved.content_id }
}

/** A canvas with words put in and a template that uses them, saved by the engine. */
export async function saveCanvas(at, title) {
  const { status, value } = await at.post('/api/environment/v1/tools/patch/call', {
    action: 'create',
    title,
    patch: {
      id: '',
      title,
      nodes: [
        { id: 'words', op: 'input', params: { items: ['a lighthouse'] }, ui: { x: 80, y: 120 } },
        { id: 'line', op: 'text.template', params: { template: 'Paint {{in}}' }, ui: { x: 420, y: 120 } },
      ],
      wires: [{ id: 'w1', from: { node: 'words', port: 'out' }, to: { node: 'line', port: 'in' } }],
    },
  })
  const id = value.result?.view?.patch?.id
  if (!id) throw new Error(`patch create: ${status} ${JSON.stringify(value).slice(0, 600)}`)
  return id
}

/** Starts a run and waits for its receipt. */
export async function runQuick(at, saved, { value = 40, increment = 2, invocation = crypto.randomUUID(), key } = {}) {
  const started = await at.post(
    '/api/environment/v1/program-runs',
    {
      program: saved.program,
      node_id: saved.nodeId,
      options: {
        invocation_id: invocation,
        inputs: { quick: { value } },
        tweaks: { quick: { increment } },
      },
    },
    key,
  )
  if (started.status >= 400) return { status: started.status, refused: started.value }
  const runId = started.value.run_id
  for (let i = 0; i < 80; i++) {
    const receipt = await graph(at, { action: 'run_receipt', run_id: runId }).catch(() => undefined)
    if (receipt?.receipt_id) return { status: started.status, runId, receipt }
    await new Promise((again) => setTimeout(again, 250))
  }
  throw new Error(`run ${runId} gave no receipt`)
}
