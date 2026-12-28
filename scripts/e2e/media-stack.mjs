// SOURCING: node:http for the provider, node:zlib for its PNG, node:child_process for the
// engine binary and Vite's own CLI. Nothing here reaches past 127.0.0.1.
//
// A real engine and a real UI of a script's own, with a STAND-IN image provider and, where
// a script chats, a STAND-IN chat model, both served by the script: nothing made here is
// evidence of real generation. The engine gets a throwaway data directory and an
// environment holding nothing of yours: no saved keys, and a proxy that refuses anything
// bound for another host.
//
//   THEOREM_SERVER=<binary>   defaults to ../demo/rustyred-thg-server-8fd304e0
import { spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import {
  mkdirSync,
  mkdtempSync,
  openSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { crc32, deflateSync } from 'node:zlib'

/** An image of this script's own: a yellow disc on a green ground, varied slightly per call. */
function picture(width, height, variant = 0) {
  const rows = Buffer.alloc((width * 3 + 1) * height)
  const shift = (variant * 29) % 120
  const disc = [240 - (shift % 60), 200 - (shift % 40), 40 + shift]
  const ground = [40 + (shift % 50), 120, 90 + (shift % 45)]
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const inside = (x - width / 3) ** 2 + (y - height / 3) ** 2 < 900
      rows.set(inside ? disc : ground, y * (width * 3 + 1) + 1 + x * 3)
    }
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data])
    const framed = Buffer.alloc(body.length + 8)
    framed.writeUInt32BE(data.length, 0)
    body.copy(framed, 4)
    framed.writeUInt32BE(crc32(body), body.length + 4)
    return framed
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header.set([8, 2, 0, 0, 0], 8)
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows)),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

/** Extract ordered image signatures (dimensions + sha256) and prompt text from an OpenRouter-shaped request body. */
function inspectProviderRequest(parsed) {
  const imageDataUrls = []
  const promptParts = []
  const collectContent = (content) => {
    if (typeof content === 'string') {
      promptParts.push(content)
      return
    }
    if (!Array.isArray(content)) return
    for (const part of content) {
      if (!part || typeof part !== 'object') continue
      if (typeof part.text === 'string') promptParts.push(part.text)
      const url =
        typeof part.image_url === 'string'
          ? part.image_url
          : typeof part.image_url?.url === 'string'
            ? part.image_url.url
            : typeof part.url === 'string'
              ? part.url
              : undefined
      if (url) imageDataUrls.push(url)
    }
  }
  for (const msg of parsed?.messages ?? []) {
    collectContent(msg?.content)
  }
  const imageSignatures = imageDataUrls.map((url) => {
    const match = /^data:([^;,]+);base64,(.+)$/i.exec(url)
    if (!match) return { url: url.slice(0, 80) }
    const buf = Buffer.from(match[2], 'base64')
    const sha256 = createHash('sha256').update(buf).digest('hex')
    const isPng =
      buf.length >= 24 &&
      buf.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))
    return {
      mime: match[1],
      bytes: buf.length,
      sha256,
      ...(isPng
        ? {
            width: buf.readUInt32BE(16),
            height: buf.readUInt32BE(20),
          }
        : {}),
    }
  })
  return {
    model: parsed?.model,
    imageConfig: parsed?.image_config ?? null,
    promptText: promptParts.join('\n').trim(),
    imageDataUrls,
    imageSignatures,
  }
}

/** The stand-in provider. `mode` is how it answers the next request. */
export const provider = {
  mode: 'image',
  requests: 0,
  held: [],
  capturedRequests: [],
  /** Milliseconds the next answers wait before they are sent, so a run can be caught mid-flight. */
  delayMs: 0,
  /** How many of the next requests it refuses (a content filter, as `mode: 'refuse'` does). */
  failNext: 0,
}
export const answerImage = (response, cost) => {
  const png = picture(384, 256, provider.requests).toString('base64')
  response.writeHead(200, { 'content-type': 'application/json' })
  response.end(
    JSON.stringify({
      id: `gen-standin-${provider.requests}`,
      choices: [
        {
          finish_reason: 'stop',
          message: {
            images: [{ image_url: { url: `data:image/png;base64,${png}` } }],
          },
        },
      ],
      ...(cost && { usage: { cost: 0.012 } }),
    }),
  )
}
const listener = createServer((request, response) => {
  const chunks = []
  request.on('data', (chunk) => chunks.push(chunk))
  request.on('end', () => {
    // An invoice it never has: a cost the answer omits stays unstated.
    if (request.method !== 'POST') return response.writeHead(404).end()
    provider.requests += 1
    const raw = Buffer.concat(chunks).toString('utf8')
    let parsed = null
    try {
      parsed = raw ? JSON.parse(raw) : null
    } catch {
      parsed = null
    }
    provider.capturedRequests.push({
      index: provider.requests,
      url: request.url,
      ...inspectProviderRequest(parsed),
      body: parsed,
    })
    if (provider.mode === 'hold') return provider.held.push(response)
    if (provider.mode === 'drop') return response.socket.destroy()
    const refused = provider.mode === 'refuse' || provider.failNext > 0
    if (provider.failNext > 0) provider.failNext -= 1
    const cost = provider.mode !== 'nocost'
    const index = provider.requests
    const answer = () => {
      if (refused) {
        response.writeHead(200, { 'content-type': 'application/json' })
        return response.end(
          JSON.stringify({
            id: `gen-standin-${index}`,
            choices: [{ finish_reason: 'content_filter', message: {} }],
            usage: { cost: 0 },
          }),
        )
      }
      answerImage(response, cost)
    }
    if (provider.delayMs > 0) setTimeout(answer, provider.delayMs)
    else answer()
  })
})
/** The stand-in chat model: what it was asked, for a failing script to show. */
export const chatModel = { requests: [] }
const CHAT = { provider: 'standin', model: 'standin-chat' }

/** Finds the image tool, describes it and calls it, the way the default profile does. */
const imageCall = (prompt, editable) => ({
  language: 'python',
  code: [
    "found = search_tools(query='generate an image')['hits']",
    "target = [h['canonical_id'] for h in found if h['canonical_id'].endswith('image_generate')][0]",
    "binding = describe_tool(target=target)['binding_id']",
    `invoke(binding=binding, arguments={'modelId': 'google/gemini-2.5-flash-image', 'prompt': ${JSON.stringify(prompt)}, 'editable': ${editable ? 'True' : 'False'}})['result']`,
  ].join('\n'),
})

/** Finds `image_edit`, describes it, and invokes it with combined (default) or batch mode. */
const imageEditCall = ({ source, refs, prompt, ratio, mode }) => ({
  language: 'python',
  code: [
    "found = search_tools(query='edit an existing durable image')['hits']",
    "target = [h['canonical_id'] for h in found if h['canonical_id'].endswith('image_edit')][0]",
    "binding = describe_tool(target=target)['binding_id']",
    `invoke(binding=binding, arguments=${JSON.stringify({
      modelId: 'google/gemini-2.5-flash-image',
      prompt,
      sourceAssetId: source,
      referenceAssetIds: refs,
      aspectRatio: ratio,
      ...(mode ? { mode } : {}),
    })})['result']`,
  ].join('\n'),
})

/** One reply: a call of the tool for a person's request, one sentence after it. */
function reply({ messages = [], tools = [] }) {
  // Ignore trailing system context manifests injected after the latest user or tool turn.
  const last =
    [...messages].reverse().find((m) => m?.role !== 'system') ?? messages.at(-1)
  const text =
    typeof last?.content === 'string'
      ? last.content
      : (last?.content ?? []).map((part) => part.text ?? '').join(' ')
  if (last?.role === 'user' && tools.length) {
    const editCombined =
      /Edit chat 1plus2:\s*source=(asset:[^\s]+)\s+refs=(asset:[^\s,]+),(asset:[^\s]+)\s+prompt="([^"]+)"\s+ratio="([^"]+)"/.exec(
        text,
      )
    if (editCombined) {
      const [, source, ref1, ref2, prompt, ratio] = editCombined
      const call = imageEditCall({
        source,
        refs: [ref1, ref2],
        prompt,
        ratio,
      })
      return {
        tool_calls: [
          {
            index: 0,
            id: `call_${chatModel.requests.length}`,
            type: 'function',
            function: { name: 'codemode', arguments: JSON.stringify(call) },
          },
        ],
      }
    }
    const editBatch =
      /Edit chat batch3:\s*source=(asset:[^\s]+)\s+refs=(asset:[^\s,]+),(asset:[^\s]+)\s+prompt="([^"]+)"\s+ratio="([^"]+)"/.exec(
        text,
      )
    if (editBatch) {
      const [, source, ref1, ref2, prompt, ratio] = editBatch
      const call = imageEditCall({
        source,
        refs: [ref1, ref2],
        prompt,
        ratio,
        mode: 'batch',
      })
      return {
        tool_calls: [
          {
            index: 0,
            id: `call_${chatModel.requests.length}`,
            type: 'function',
            function: { name: 'codemode', arguments: JSON.stringify(call) },
          },
        ],
      }
    }
    const wanted = /Make a [^.]*photograph[^.]*\./.exec(text)
    if (wanted) {
      const call = imageCall(wanted[0], /print/i.test(text))
      return {
        tool_calls: [
          {
            index: 0,
            id: `call_${chatModel.requests.length}`,
            type: 'function',
            function: { name: 'codemode', arguments: JSON.stringify(call) },
          },
        ],
      }
    }
  }
  return { content: 'The request is waiting for your approval.' }
}

const chatListener = createServer((request, response) => {
  let raw = ''
  request.on('data', (chunk) => (raw += chunk))
  request.on('end', () => {
    if (request.method !== 'POST') return response.writeHead(404).end()
    const asked = JSON.parse(raw)
    chatModel.requests.push(asked)
    const message = reply(asked)
    const finish = message.tool_calls ? 'tool_calls' : 'stop'
    const usage = { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 }
    const base = { id: 'chatcmpl-standin', model: CHAT.model, created: 0 }
    if (!asked.stream) {
      response.writeHead(200, { 'content-type': 'application/json' })
      return response.end(
        JSON.stringify({
          ...base,
          object: 'chat.completion',
          choices: [
            {
              index: 0,
              finish_reason: finish,
              message: { role: 'assistant', content: null, ...message },
            },
          ],
          usage,
        }),
      )
    }
    response.writeHead(200, { 'content-type': 'text/event-stream' })
    const chunk = (more) =>
      response.write(
        `data: ${JSON.stringify({ ...base, object: 'chat.completion.chunk', ...more })}\n\n`,
      )
    chunk({ choices: [{ index: 0, delta: { role: 'assistant', ...message } }] })
    chunk({ choices: [{ index: 0, delta: {}, finish_reason: finish }] })
    chunk({ choices: [], usage })
    response.end('data: [DONE]\n\n')
  })
})

/** Hosts the engine tried to reach past this machine. Each is refused here. */
export const turnedAway = new Set()
const proxy = createServer((request, response) => {
  turnedAway.add(new URL(request.url, 'http://unknown').host)
  response.writeHead(403).end()
})
proxy.on('connect', (request, socket) => {
  turnedAway.add(request.url)
  // One that hangs up before it hears the refusal is refused all the same.
  socket.on('error', () => {})
  socket.end('HTTP/1.1 403 Forbidden\r\n\r\n')
})

const listening = (server) =>
  new Promise((done) =>
    server.listen(0, '127.0.0.1', () => done(server.address().port)),
  )

/**
 * Only the stand-in image provider and the refusing proxy, for a script that runs its own
 * engine: the addresses they listen on, and `stop`. `provider` and `turnedAway` tell what reached them.
 */
export async function startStandIns() {
  const [providerPort, proxyPort] = await Promise.all(
    [listener, proxy].map(listening),
  )
  return {
    providerEndpoint: `http://127.0.0.1:${providerPort}/api/v1/chat/completions`,
    proxy: `http://127.0.0.1:${proxyPort}`,
    /** Stops both listeners, so the script can end. */
    stop: () =>
      Promise.all(
        [listener, proxy].map(
          (server) =>
            new Promise((done) => {
              server.close(done)
              server.closeAllConnections()
            }),
        ),
      ),
  }
}

/**
 * Starts the provider, the engine and the UI, and sets UI_ORIGIN: import media-lib after
 * this. Every line the script prints from here on is labelled. All stop when it exits.
 *
 * `outbound` is for a script that sends the engine's traffic through a proxy of its own
 * (media-guard.mjs): `proxy` is its address, `noProxy` the hosts that skip it, and `host`
 * the name the stand-ins are reached by. With `live` the engine is given a real provider
 * instead of the stand-ins: `live.env` goes to the engine and to no other process, and
 * `live.chat` is the catalog row (and `live.chatModel` its `provider/model`) it chats with.
 *
 * Without `uiPort` there is only the engine, for a client that is not a page.
 *
 * `env` adds to what the engine alone is given, such as where a local tool is. The object is
 * read at each start, so a script can take a tool away and start the engine again.
 */
export async function startStack({
  name,
  serverPort,
  uiPort,
  chat,
  outbound,
  env = {},
}) {
  const say = console.log
  const label = chat
    ? 'stand-in provider and chat model |'
    : 'stand-in provider |'
  console.log = (...words) => say(label, ...words)
  const SERVER_PORT = serverPort
  const UI_PORT = uiPort
  const binary = resolve(
    process.env.THEOREM_SERVER ?? '../demo/rustyred-thg-server-8fd304e0',
  )
  process.env.UI_ORIGIN = `http://127.0.0.1:${UI_PORT}`
  const [providerPort, chatPort, proxyPort] = await Promise.all(
    [listener, chatListener, proxy].map(listening),
  )

  const home = mkdtempSync(join(tmpdir(), `${name}-`))
  for (const part of ['data', 'home', 'ui-home', 'tmp'])
    mkdirSync(join(home, part))
  const token = `standin-${randomUUID()}`
  const children = []
  const start = (part, command, args, env) => {
    const log = openSync(join(home, `${part}.log`), 'a')
    const child = spawn(command, args, { env, stdio: ['ignore', log, log] })
    children.push(child)
    return child
  }
  let done = false
  process.on('exit', (code) => {
    // Both are throwaways, and neither may still be writing when its data goes.
    for (const child of children) child.kill('SIGKILL')
    // A failed run keeps its server and UI logs.
    if (done && code === 0)
      rmSync(home, {
        recursive: true,
        force: true,
        maxRetries: 10,
        retryDelay: 100,
      })
    else say(`${label} logs kept in ${home}`)
  })
  const answering = async (url) => {
    for (let i = 0; i < 240; i++) {
      if (await fetch(url).catch(() => undefined)) return
      await new Promise((again) => setTimeout(again, 500))
    }
    throw new Error(`nothing answers at ${url}; see ${home}`)
  }

  const live = outbound?.live
  const host = outbound?.host ?? '127.0.0.1'
  const proxyUrl = outbound?.proxy ?? `http://127.0.0.1:${proxyPort}`
  const serverEnv = {
    PATH: '/usr/bin:/bin',
    HOME: join(home, 'home'),
    TMPDIR: join(home, 'tmp'),
    RUST_LOG: 'warn',
    RUSTY_RED_HOST: '127.0.0.1',
    RUSTY_RED_PORT: String(SERVER_PORT),
    RUSTY_RED_DATA_DIR: join(home, 'data'),
    RUSTY_RED_REQUIRE_AUTH: 'true',
    RUSTY_RED_API_TOKENS: `${token}=tenant:media-standin|tenant:read|tenant:write|graph:read|graph:write|models:invoke`,
    ...(live
      ? {}
      : {
          THEOREM_IMAGE_ENDPOINT: `http://${host}:${providerPort}/api/v1/chat/completions`,
          THEOREM_IMAGE_API_KEY: 'test-key',
        }),
    THEOREM_DISABLE_KEYCHAIN: '1',
    HTTPS_PROXY: proxyUrl,
    HTTP_PROXY: proxyUrl,
    NO_PROXY: outbound?.noProxy ?? '127.0.0.1,localhost',
    ...live?.env,
  }
  // A chat model the deployment points at its own address: a user catalog row, pinned.
  if (chat) {
    const catalog = join(home, 'models.json')
    const row = live?.chat ?? {
      provider: CHAT.provider,
      model_id: CHAT.model,
      endpoint: `http://${host}:${chatPort}/v1`,
      credential_ref: 'env:STANDIN_CHAT_KEY',
    }
    writeFileSync(
      catalog,
      JSON.stringify({
        models: {
          [row.provider]: {
            [row.model_id]: {
              ...row,
              request_shape: 'openai_chat_completions',
              // Without it the engine offers the model no tools.
              native_tools: true,
              context_window: 128000,
              max_output_tokens: 4096,
            },
          },
        },
      }),
    )
    Object.assign(serverEnv, {
      THEOREM_MODELS_JSON: catalog,
      THEOREMWEB_CHAT_MODEL:
        live?.chatModel ?? `${CHAT.provider}/${CHAT.model}`,
      ...(live ? {} : { STANDIN_CHAT_KEY: 'test-key' }),
    })
  }
  const startServer = async () => {
    const server = start('server', binary, [], { ...serverEnv, ...env })
    await answering(`http://127.0.0.1:${SERVER_PORT}/`)
    return server
  }
  let server = await startServer()
  const engine = { url: `http://127.0.0.1:${SERVER_PORT}`, token }
  if (UI_PORT) {
    start(
      'ui',
      process.execPath,
      [
        'node_modules/vite/bin/vite.js',
        'dev',
        '--host',
        '127.0.0.1',
        '--port',
        String(UI_PORT),
        '--strictPort',
      ],
      {
        PATH: process.env.PATH,
        HOME: join(home, 'ui-home'),
        TMPDIR: join(home, 'tmp'),
        THEOREM_API_URL: `http://127.0.0.1:${SERVER_PORT}`,
        THEOREM_API_TOKEN: token,
      },
    )
    await answering(`${process.env.UI_ORIGIN}/`)
  }

  return {
    /** Where the engine answers a client of its own, and the token it knows. */
    engine,
    /** Where the engine's and the UI's logs are kept. */
    home,
    /** Kills the engine where it stands, as a crash would; its data stays. */
    killServer: () => server.kill('SIGKILL'),
    async startServer() {
      server = await startServer()
    },
    /** The script reached its end: a clean exit may drop the throwaway data. */
    finished() {
      done = true
    },
  }
}
