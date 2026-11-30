// SOURCING: Nushell's Language Server page (nushell.sh/book/language_server.html): the built-in server is `nu --lsp`, it loads user configuration and plugins at startup by default, and startup commands that write to stdout corrupt the LSP stream. LSP base protocol framing (`Content-Length` header, blank line, JSON body). No process is started here: the descriptor is the declaration the host's language provider launches from.

/** A language server the workbench declares, so its launch is never inferred from a document. */
export interface LanguageServerDescriptor {
  id: string
  languageIds: readonly string[]
  extensions: readonly string[]
  /** Program then arguments, each its own element. */
  argv: readonly string[]
  /** Where it starts: the workspace root, so project modules resolve. */
  workspaceRoot: string
  /** The startup configuration the server runs under. */
  configuration:
    { kind: 'none' } | { kind: 'declared'; config: string; envConfig?: string }
}

/**
 * The declared Nu server. With no declared configuration it starts with `--no-config-file`, so the user's
 * config and startup commands cannot write into the protocol stream; with one, exactly those files load.
 */
export function nuLanguageServer(options: {
  workspaceRoot: string
  config?: string
  envConfig?: string
  includePath?: readonly string[]
}): LanguageServerDescriptor {
  const { workspaceRoot, config, envConfig, includePath = [] } = options
  return {
    id: 'nu',
    languageIds: ['nu'],
    extensions: ['.nu'],
    argv: [
      'nu',
      ...(config === undefined
        ? ['--no-config-file']
        : [
            '--config',
            config,
            ...(envConfig !== undefined ? ['--env-config', envConfig] : []),
          ]),
      ...(includePath.length ? ['--include-path', includePath.join(':')] : []),
      '--lsp',
    ],
    workspaceRoot,
    configuration:
      config === undefined
        ? { kind: 'none' }
        : {
            kind: 'declared',
            config,
            ...(envConfig !== undefined ? { envConfig } : {}),
          },
  }
}

export const LANGUAGE_SERVERS = (workspaceRoot: string) => [
  nuLanguageServer({ workspaceRoot }),
]

/**
 * Reads a server's stdout as LSP frames. Bytes that are not part of a frame (a banner, a startup command's
 * output) are kept apart as `noise` and never reach the protocol, so one stray line cannot corrupt a message.
 */
export function createFrameReader() {
  let buffer = ''
  const noise: string[] = []
  return {
    noise,
    push(chunk: string): unknown[] {
      buffer += chunk
      const messages: unknown[] = []
      for (;;) {
        const start = buffer.indexOf('Content-Length:')
        if (start === -1) {
          // Keep a possible partial header at the tail; everything before it is not protocol.
          const keep = buffer.lastIndexOf('\n') + 1
          if (keep > 0) {
            noise.push(buffer.slice(0, keep))
            buffer = buffer.slice(keep)
          }
          return messages
        }
        if (start > 0) {
          noise.push(buffer.slice(0, start))
          buffer = buffer.slice(start)
        }
        const gap = buffer.indexOf('\r\n\r\n')
        if (gap === -1) return messages
        const length = Number(/Content-Length:\s*(\d+)/.exec(buffer)?.[1])
        const bodyStart = gap + 4
        const bytes = new TextEncoder().encode(buffer.slice(bodyStart))
        if (bytes.length < length) return messages
        const body = new TextDecoder().decode(bytes.slice(0, length))
        const used =
          new TextEncoder().encode(buffer.slice(0, bodyStart)).length + length
        buffer = new TextDecoder().decode(
          new TextEncoder().encode(buffer).slice(used),
        )
        try {
          messages.push(JSON.parse(body))
        } catch {
          noise.push(body)
        }
      }
    },
  }
}
