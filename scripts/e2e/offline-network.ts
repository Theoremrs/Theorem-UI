// A Bun preload that makes every way out of this process fail loudly, so a run
// under it proves what it claims: no chat, no session, no credentials, no model
// provider, no service — nothing but the filesystem and the package.
//
//   bun --preload scripts/e2e/offline-network.ts <script> ...
//
// It patches the objects a script would actually reach for — `fetch`,
// `WebSocket`, and the socket every TCP connection goes through — rather than
// trusting that nothing calls them, and sets THEOREM_OFFLINE so a script can say
// which world it ran in. ESM namespace objects are read-only in Bun, so the
// patches go on the prototypes they expose.
const refuse = (what: string) => (): never => {
  throw new Error(`network disabled: ${what} was called in an offline run`)
}

process.env.THEOREM_OFFLINE = '1'

globalThis.fetch = refuse('fetch') as unknown as typeof fetch
globalThis.WebSocket = class {
  constructor() {
    refuse('WebSocket')()
  }
} as unknown as typeof WebSocket

/** Patches one property, and says whether it took. */
function patch(target: object, key: string, value: unknown): boolean {
  try {
    Object.defineProperty(target, key, {
      value,
      configurable: true,
      writable: true,
    })
    return true
  } catch {
    return false
  }
}

const net = await import('node:net')
const http = await import('node:http')
const dns = await import('node:dns')

// Every TCP connection a Node-style client makes goes through a socket.
const sockets = patch(net.Socket.prototype, 'connect', refuse('net.Socket.connect'))
// Bun's own HTTP client and the agents built on sockets.
const agents = patch(
  http.Agent.prototype,
  'createConnection',
  refuse('http.Agent.createConnection'),
)
const lookups = patch(dns.promises, 'lookup', refuse('dns.promises.lookup'))

if (!sockets || !agents || !lookups) {
  console.error(
    `offline-network: could not disable the network (socket ${sockets}, agent ${agents}, dns ${lookups})`,
  )
  process.exit(9)
}

// A module, so the top-level `await import` above is allowed.
export {}
