// A whole Theorem on this machine, signed in the way production is:
//
//   browser -> this UI -> Theorem's OAuth issuer -> a local OpenID provider
//
// The UI, its proxy, the issuer, the store, the agent and the Librarian are the
// real programs, and models are real calls through Theorem's catalog, using the
// keys in ~/.theorem/provider-keys.env. Only the identity provider is local.
//
//   E2E_SERVER_BIN=<path to rustyred-thg-server> node scripts/e2e/stack.mjs
//
// Pass --built after `bun run build` to serve the deployable Nitro output
// instead of the dev server with the same API and sign-in configuration.
//
// Then, in another shell: node scripts/e2e/review.mjs
//
// With E2E_IDENTITY=neon, people sign in the way production offers: GitHub
// beside email, where email runs through scripts/e2e/neon-standin.mjs as Neon
// Auth would. The issuer binds the stand-in's claude-e2e account to the
// claude-e2e tenant; its stranger account is bound to nothing and must be
// refused. GitHub is offered with a placeholder client, so choosing it fails at
// GitHub. The accounts' passwords are in secrets.json under neonPasswords.
// Generated secrets stay in E2E_DATA_DIR, in a file only this user can read.
//
// With E2E_TWO_WORKSPACES set, the second test person (OTHER_ACCOUNT in
// config.mjs) is admitted too, with a workspace of their own, while models stay
// real: for checking that one workspace's classes and records never reach the
// other's.
//
// With E2E_CONTEXT_STANDIN set, for scripts/e2e/crm-context.mjs, no real model
// is called at all: scripts/e2e/context-standin.mjs sits in OpenRouter's place,
// keeps each request and answers from the saved records in it.
//
// With E2E_MEMORY_STANDIN set, the UI reaches Theorem through
// scripts/e2e/memory-standin.mjs, which passes every request on and can force
// one to fail. It invents no other answer.
//
// With E2E_LOCAL_HOME set, for scripts/e2e/memory-discovery.mjs, the server runs
// as a node on the person's own machine (`--local-node`) and may read session
// folders. It is given that directory as HOME and THEOREM_HOME, so it finds only
// what a scenario wrote there, never this machine's own histories.
//
// With E2E_IDE_HOST_BIN (a built theorem-ide-host) and E2E_HERDR_HC (a herdr-core binary) set,
// for scripts/e2e/workbench.mjs, a real IDE host runs beside the server on E2E_IDE_HOST_PORT, with
// Herdr terminals in a core session of its own (scripts/e2e/ide-host.mjs), and the server is bound
// to it. The host is not supervised here, so a scenario can kill it and start it again.
//
// With E2E_KEY_STANDIN set, for scripts/e2e/keys.mjs, the deployment has no OpenRouter
// key and reaches OpenRouter through scripts/e2e/provider-standin.mjs. That takes only
// a generated test key and swaps in the real one as it forwards, so a page never
// holds a real key.
//
// With E2E_SCRIPTED_MODEL set, for scripts/e2e/project-context.mjs, Theorem's
// catalog also lists fixture/scripted, served by scripts/e2e/scripted-model.mjs:
// a model that follows a rule, so a scenario can say what a turn will do. It is
// the deployment's default model too, so /models reports it as the default and
// a turn that names no model runs on it.
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import {
  createWriteStream,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { homedir, userInfo } from 'node:os'
import { join, resolve } from 'node:path'
import { parseEnv } from 'node:util'
import {
  ACCOUNT,
  API,
  API_PORT,
  DATA_DIR,
  IDENTITY,
  IDENTITY_MODE,
  MEMORY_STANDIN,
  MEMORY_STANDIN_PORT,
  NEON,
  NEON_ACCOUNTS,
  OTHER_ACCOUNT,
  SCRIPTED,
  SCRIPTED_MODEL,
  SCRIPTED_PORT,
  STANDIN,
  STANDIN_PORT,
  UI,
  UI_PORT,
} from './config.mjs'
import {
  HOSTS_FILE,
  hostUp,
  ideHostEnabled,
  prepareIdeHost,
  startHost,
  stopIdeHost,
} from './ide-host.mjs'

const CLIENT_ID = 'theorem-ui-e2e'
const IDENTITY_CLIENT_ID = 'theorem-e2e'
// A store whose journal has grown replays for minutes before Theorem answers.
const READY_ATTEMPTS = 600
const READY_INTERVAL_MS = 1_000
const STANDIN_MODELS = [
  'deepseek/deepseek-v4-flash-0731',
  'deepseek/deepseek-v4-pro-0813',
  'deepseek/deepseek-v4.1-flash',
  'deepseek/deepseek-v4.1-flash-1017',
  'minimax/minimax-m3',
  'qwen/qwen3.8-flash',
  'thinkingmachines/inkling',
  'z-ai/glm-5.3',
  'z-ai/glm-5.3-flash',
]

const root = resolve(import.meta.dirname, '../..')
const server = process.env.E2E_SERVER_BIN
if (!server || !existsSync(server)) {
  console.error('Set E2E_SERVER_BIN to a built rustyred-thg-server.')
  process.exit(1)
}
// `--built` and E2E_UI_BUILT=1 both serve the built UI; see the ui start below.
const built =
  process.argv.includes('--built') || Boolean(process.env.E2E_UI_BUILT)
const worker = process.argv.includes('--worker')
if (worker && (built || IDENTITY_MODE !== 'oidc')) {
  throw new Error('--worker uses local OIDC and replaces --built')
}
if (worker && !existsSync(join(root, '.output/server/wrangler.json'))) {
  throw new Error('Run bun run build:cloudflare before --worker')
}
const builtEntry = '.output/server/index.mjs'
if (built && !existsSync(join(root, builtEntry))) {
  console.error('Run `bun run build` before starting the stack with --built.')
  process.exit(1)
}

const localHome = process.env.E2E_LOCAL_HOME
  ? resolve(process.env.E2E_LOCAL_HOME)
  : undefined
// userInfo, not homedir(): HOME may already have been pointed somewhere else.
if (localHome && (localHome === userInfo().homedir || !existsSync(localHome))) {
  console.error('E2E_LOCAL_HOME names a made-up home directory that exists.')
  process.exit(1)
}

function secrets() {
  const path = join(DATA_DIR, 'secrets.json')
  const hex = (bytes) => randomBytes(bytes).toString('hex')
  const all = {
    sessionSigningKey: hex(32),
    publicationSigningKey: hex(32),
    identityClientSecret: hex(24),
    identityCookieKey: hex(24),
    uiSessionSecret: hex(32),
    testProviderKey: `sk-or-e2e-${hex(24)}`,
    neonSecret: hex(32),
    neonCookieSecret: hex(32),
    neonPasswords: Object.fromEntries(
      Object.keys(NEON_ACCOUNTS).map((name) => [name, hex(16)]),
    ),
    ...(existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {}),
  }
  writeFileSync(path, JSON.stringify(all), { mode: 0o600 })
  return all
}

function providerKeys() {
  const path = join(homedir(), '.theorem', 'provider-keys.env')
  return existsSync(path) ? parseEnv(readFileSync(path, 'utf8')) : {}
}

const children = []
function start(name, command, args, env) {
  const log = createWriteStream(join(DATA_DIR, 'logs', `${name}.log`), {
    flags: 'a',
  })
  const child = spawn(command, args, {
    cwd: root,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  child.stdout.pipe(log)
  child.stderr.pipe(log)
  child.on('exit', (code) => {
    console.error(`${name} exited with ${code}`)
    stop(1)
  })
  children.push(child)
}

function stop(code) {
  if (ideHostEnabled) stopIdeHost()
  for (const child of children) {
    child.removeAllListeners('exit')
    child.kill()
  }
  process.exit(code)
}
process.on('SIGINT', () => stop(0))
process.on('SIGTERM', () => stop(0))

async function ready(name, url) {
  for (let attempt = 0; attempt < READY_ATTEMPTS; attempt++) {
    const response = await fetch(url).catch(() => undefined)
    if (response?.ok) return console.log(`${name} ready: ${url}`)
    await new Promise((settle) => setTimeout(settle, READY_INTERVAL_MS))
  }
  console.error(`${name} did not become ready: ${url}`)
  stop(1)
}

mkdirSync(join(DATA_DIR, 'logs'), { recursive: true, mode: 0o700 })
mkdirSync(join(DATA_DIR, 'store'), { recursive: true, mode: 0o700 })
const secret = secrets()

/** Starts the identity provider; returns the issuer's settings for it. */
async function identity() {
  if (IDENTITY_MODE === 'oidc') {
    start('identity', process.execPath, ['scripts/e2e/identity.mjs'], {
      ...process.env,
      E2E_IDENTITY_CLIENT_ID: IDENTITY_CLIENT_ID,
      E2E_IDENTITY_CLIENT_SECRET: secret.identityClientSecret,
      E2E_IDENTITY_COOKIE_KEY: secret.identityCookieKey,
      E2E_ISSUER_CALLBACK: `${API}/oauth/callback`,
    })
    await ready('identity', `${IDENTITY}/.well-known/openid-configuration`)
    return {
      server: {
        RUSTY_RED_OAUTH_IDENTITY_PROVIDER: 'oidc',
        RUSTY_RED_OIDC_ISSUER: IDENTITY,
        RUSTY_RED_OIDC_AUTHORIZATION_ENDPOINT: `${IDENTITY}/auth`,
        RUSTY_RED_OIDC_TOKEN_ENDPOINT: `${IDENTITY}/token`,
        RUSTY_RED_OIDC_USERINFO_ENDPOINT: `${IDENTITY}/me`,
        RUSTY_RED_OIDC_CLIENT_ID: IDENTITY_CLIENT_ID,
        RUSTY_RED_OIDC_CLIENT_SECRET: secret.identityClientSecret,
      },
      ui: {},
    }
  }
  const statePath = join(DATA_DIR, 'neon-state.json')
  rmSync(statePath, { force: true })
  start('neon', process.execPath, ['scripts/e2e/neon-standin.mjs'], {
    ...process.env,
    E2E_NEON_ORIGIN: NEON,
    E2E_NEON_UI: UI,
    E2E_ISSUER_CALLBACK: `${API}/oauth/callback`,
    E2E_NEON_SECRET: secret.neonSecret,
    E2E_NEON_STATE: statePath,
    E2E_NEON_ACCOUNTS: JSON.stringify(
      Object.fromEntries(
        Object.entries(NEON_ACCOUNTS).map(([name, email]) => [
          name,
          { email, password: secret.neonPasswords[name] },
        ]),
      ),
    ),
  })
  await ready('neon', `${NEON}/health`)
  // The stand-in seeds its accounts and the issuer's client after it listens.
  for (let attempt = 0; !existsSync(statePath); attempt++) {
    if (attempt === READY_ATTEMPTS) {
      console.error('The Neon stand-in wrote no state.')
      stop(1)
    }
    await new Promise((settle) => setTimeout(settle, 250))
  }
  const neon = JSON.parse(readFileSync(statePath, 'utf8'))
  return {
    server: {
      RUSTY_RED_OAUTH_IDENTITY_PROVIDERS: 'github,oidc',
      RUSTY_RED_GITHUB_OAUTH_CLIENT_ID: 'e2e-placeholder',
      RUSTY_RED_GITHUB_OAUTH_CLIENT_SECRET: 'e2e-placeholder',
      RUSTY_RED_OIDC_DISPLAY_NAME: 'email',
      RUSTY_RED_OIDC_ISSUER: neon.issuer,
      RUSTY_RED_OIDC_AUTHORIZATION_ENDPOINT: `${neon.issuer}/oauth2/authorize`,
      RUSTY_RED_OIDC_TOKEN_ENDPOINT: `${neon.issuer}/oauth2/token`,
      RUSTY_RED_OIDC_USERINFO_ENDPOINT: `${neon.issuer}/oauth2/userinfo`,
      RUSTY_RED_OIDC_CLIENT_ID: neon.clientId,
      RUSTY_RED_OIDC_CLIENT_SECRET: neon.clientSecret,
      RUSTY_RED_OAUTH_IDENTITY_BINDINGS_JSON: JSON.stringify([
        { issuer: neon.issuer, subject: neon.users[ACCOUNT], tenant: ACCOUNT },
      ]),
    },
    ui: {
      NEON_AUTH_BASE_URL: neon.issuer,
      NEON_AUTH_COOKIE_SECRET: secret.neonCookieSecret,
    },
  }
}
const signIn = await identity()

const serverEnv = { ...process.env, ...(process.env.E2E_CONTEXT_STANDIN ? {} : providerKeys()) }
const catalogWriters = [
  'E2E_KEY_STANDIN',
  'E2E_SCRIPTED_MODEL',
  'E2E_CONTEXT_STANDIN',
].filter((name) => process.env[name])
if (catalogWriters.length > 1) {
  console.error(
    `${catalogWriters.join(' and ')} each write the catalog. Set one.`,
  )
  process.exit(1)
}
if (process.env.E2E_SCRIPTED_MODEL) {
  start(
    'scripted-model',
    process.execPath,
    ['scripts/e2e/scripted-model.mjs'],
    {
      ...process.env,
      E2E_SCRIPTED_PORT: String(SCRIPTED_PORT),
    },
  )
  await ready('scripted model', `${SCRIPTED}/__calls`)
  serverEnv.THEOREM_MODELS_JSON = join(DATA_DIR, 'scripted-models.json')
  writeFileSync(
    serverEnv.THEOREM_MODELS_JSON,
    JSON.stringify({
      models: {
        [SCRIPTED_MODEL.provider]: {
          [SCRIPTED_MODEL.model]: {
            provider: SCRIPTED_MODEL.provider,
            model_id: SCRIPTED_MODEL.model,
            request_shape: 'openai_chat_completions',
            context_window: 262144,
            max_output_tokens: 4096,
            endpoint: SCRIPTED,
            credential_ref: 'env:FIXTURE_API_KEY',
            native_tools: true,
            supports_streaming: false,
          },
        },
      },
    }),
  )
  // The scripted model checks no credential; the catalog wants one named.
  serverEnv.FIXTURE_API_KEY = 'scripted-model-not-a-secret'
  // This stack has no OpenRouter credential, so the organization's shipped
  // default (an OpenRouter row) could not be bound: /models answered
  // chat_model_credential_missing and the composer had nothing to run. Make the
  // fixture the front role's model, through the provider/model pin an operator
  // uses. Assigned after provider-keys.env is merged in above, so a pin from
  // that file does not decide what this stack's default is.
  serverEnv.THEOREMWEB_CHAT_MODEL = `${SCRIPTED_MODEL.provider}/${SCRIPTED_MODEL.model}`
}
if (process.env.E2E_KEY_STANDIN) {
  start('standin', process.execPath, ['scripts/e2e/provider-standin.mjs'], {
    ...process.env,
    E2E_STANDIN_PORT: String(STANDIN_PORT),
    E2E_STANDIN_TEST_KEY: secret.testProviderKey,
    E2E_STANDIN_REAL_KEY: serverEnv.OPENROUTER_API_KEY,
  })
  await ready('standin', `${STANDIN}/__calls`)
  const endpoint = { endpoint: `${STANDIN}/api/v1` }
  const standinModels = process.env.E2E_STANDIN_MODELS
    ? process.env.E2E_STANDIN_MODELS.split(',').map((model) => model.trim())
    : STANDIN_MODELS
  serverEnv.THEOREM_MODELS_JSON = join(DATA_DIR, 'standin-models.json')
  writeFileSync(
    serverEnv.THEOREM_MODELS_JSON,
    JSON.stringify({
      models: {
        openrouter: Object.fromEntries(
          standinModels.map((model) => [model, endpoint]),
        ),
      },
    }),
  )
  if (process.env.E2E_KEY_STANDIN_PRELOAD) {
    serverEnv.OPENROUTER_API_KEY = secret.testProviderKey
  } else {
    delete serverEnv.OPENROUTER_API_KEY
  }
}

// For scripts/e2e/crm-context.mjs: every OpenRouter model answers from
// scripts/e2e/context-standin.mjs, which keeps each request whole and replies
// only from the saved records in it. The deployment's key is a generated test
// key, so nothing reaches a real provider.
if (process.env.E2E_CONTEXT_STANDIN) {
  start('standin', process.execPath, ['scripts/e2e/context-standin.mjs'], {
    ...process.env,
    E2E_STANDIN_PORT: String(STANDIN_PORT),
  })
  await ready('standin', `${STANDIN}/__requests`)
  const endpoint = { endpoint: `${STANDIN}/api/v1` }
  // An override may only re-point a model the server's own catalog ships: one
  // it does not know is read as a whole new entry, fails to parse, and takes
  // the model list down with it. A server built from an older catalog names
  // the ones it has in E2E_STANDIN_MODELS.
  const models = process.env.E2E_STANDIN_MODELS
    ? process.env.E2E_STANDIN_MODELS.split(',').map((model) => model.trim())
    : STANDIN_MODELS
  serverEnv.THEOREM_MODELS_JSON = join(DATA_DIR, 'context-models.json')
  writeFileSync(
    serverEnv.THEOREM_MODELS_JSON,
    JSON.stringify({
      models: {
        openrouter: Object.fromEntries(
          models.map((model) => [model, endpoint]),
        ),
      },
    }),
  )
  serverEnv.OPENROUTER_API_KEY = secret.testProviderKey
  // A model not listed above still reaches the stand-in and nothing else.
  serverEnv.OPENROUTER_CHAT_URL = `${STANDIN}/api/v1/chat/completions`
  // On the person's own machine, what a local-only source says may go to a
  // model on that machine and nowhere else. The stand-in is that model, so an
  // import is analysed and Theorem has something to ask about.
  if (localHome) {
    Object.assign(serverEnv, {
      THEOREM_AGENT_HEADS: 'standin',
      THEOREM_AGENT_HEAD_STANDIN_PROVIDER: 'openai',
      THEOREM_AGENT_HEAD_STANDIN_MODEL: 'standin',
      THEOREM_AGENT_HEAD_STANDIN_TRANSPORT: 'local',
      THEOREM_AGENT_HEAD_STANDIN_CREDENTIAL_REF: 'none',
      THEOREM_EXTRACTION_HEAD: 'standin',
      THEOREM_LOCAL_OPENAI_URL: `${STANDIN}/v1/chat/completions`,
    })
  }
}

// The server does not start without a web search provider. One named in
// provider-keys.env wins; otherwise the offline provider answers from a local
// manifest, so agent web searches in a scenario come back empty, not live.
const searchManifest = join(DATA_DIR, 'offline-search.jsonl')
if (!existsSync(searchManifest)) writeFileSync(searchManifest, '')

const ideHostEnv = {}
if (ideHostEnabled) {
  prepareIdeHost()
  startHost()
  for (let attempt = 0; !(await hostUp()); attempt++) {
    if (attempt === 60) {
      console.error('The IDE host did not answer.')
      stop(1)
    }
    await new Promise((settle) => setTimeout(settle, 500))
  }
  console.log('ide host ready')
  ideHostEnv.THEOREM_ENVIRONMENT_HOSTS_FILE = HOSTS_FILE
}

start('server', server, localHome ? ['--local-node'] : [], {
  ...ideHostEnv,
  RUSTYWEB_SEARCH_PROVIDERS: 'offline',
  RUSTYWEB_OFFLINE_SEARCH_MANIFEST: searchManifest,
  ...serverEnv,
  RUSTY_RED_PORT: String(API_PORT),
  ...(localHome && {
    HOME: localHome,
    THEOREM_HOME: join(localHome, '.theorem'),
    RUSTY_RED_HOST: '127.0.0.1',
  }),
  RUSTY_RED_DATA_DIR: join(DATA_DIR, 'store'),
  RUSTY_RED_ALLOWED_ORIGINS: UI,
  RUSTY_RED_RECOVERY_TIMEOUT_SECS: '1800',
  RUSTY_RED_REQUIRE_AUTH: 'true',
  RUSTY_RED_MCP_DEFAULT_TENANT: ACCOUNT,
  RUSTY_RED_PREWARM_TENANTS: ACCOUNT,
  RUSTY_RED_TENANT_ADMISSION: 'allowlist',
  RUSTY_RED_TENANT_ALLOWLIST:
    process.env.E2E_CONTEXT_STANDIN || process.env.E2E_TWO_WORKSPACES
      ? `${ACCOUNT},${OTHER_ACCOUNT}`
      : ACCOUNT,
  RUSTY_RED_SESSION_SIGNING_KEY_HEX: secret.sessionSigningKey,
  THEOREM_PUBLICATION_SIGNING_KEY_HEX: secret.publicationSigningKey,
  RUSTY_RED_OAUTH_ENABLED: 'true',
  RUSTY_RED_OAUTH_PUBLIC_URL: API,
  ...signIn.server,
  RUSTY_RED_OAUTH_CLIENTS_JSON: JSON.stringify([
    {
      client_id: CLIENT_ID,
      client_name: 'Theorem end to end',
      redirect_uris: [`${UI}/auth/callback`],
      // A signed-in person reads and changes their workspace's records with
      // graph:read and graph:write, which every client is granted; no
      // per-type record scope is added here.
      extra_scopes: ['models:invoke', 'agency:approve'],
    },
  ]),
})
await ready('server', `${API}/.well-known/oauth-authorization-server`)

const { THEOREM_API_TOKEN: _deploymentToken, ...uiEnv } = process.env
if (process.env.E2E_MEMORY_STANDIN) {
  start('memory-standin', process.execPath, ['scripts/e2e/memory-standin.mjs'], {
    ...process.env,
    E2E_MEMORY_STANDIN_PORT: String(MEMORY_STANDIN_PORT),
    E2E_MEMORY_UPSTREAM: API,
  })
  await ready('memory stand-in (forced failures)', `${MEMORY_STANDIN}/__standin/log`)
}

// A stack can serve the built UI instead of the dev server (`bun run build`,
// then --built or E2E_UI_BUILT=1). Nothing is hot-reloaded, so nothing reloads under a
// scenario, and a long run does not race whoever is editing the worktree.
start(
  'ui',
  built ? (process.env.E2E_BUN ?? 'bun') : process.execPath,
  worker
    ? ['scripts/e2e/worker.mjs']
    : built
      ? ['run', builtEntry]
      : [
          'node_modules/.bin/vite',
          'dev',
          '--port',
          String(UI_PORT),
          '--strictPort',
        ],
  {
    ...uiEnv,
    ...signIn.ui,
    ...(built && {
      NODE_ENV: 'production',
      HOST: '127.0.0.1',
      NITRO_HOST: '127.0.0.1',
      PORT: String(UI_PORT),
      NITRO_PORT: String(UI_PORT),
    }),
    THEOREM_API_URL: API,
    ...(process.env.E2E_MEMORY_STANDIN && {
      THEOREM_API_URL: MEMORY_STANDIN,
      // Sign-in still goes to the real issuer.
      THEOREM_OAUTH_ISSUER: API,
      THEOREM_OAUTH_DISCOVERY: 'oidc',
    }),
    THEOREM_OAUTH_CLIENT_ID: CLIENT_ID,
    THEOREM_SESSION_SECRET: secret.uiSessionSecret,
    // Another stack on another port would otherwise overwrite this sign-in.
    THEOREM_SESSION_COOKIE: `theorem_session_${UI_PORT}`,
  },
)
await ready('ui', `${UI}/login`)

console.log(
  `Stack is up. Sign in at ${UI} as ${ACCOUNT}. Logs: ${DATA_DIR}/logs`,
)
