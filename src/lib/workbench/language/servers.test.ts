// SOURCING: none — bun:test over ./servers and ./feed's generationGuard for the Nu language server (IDE-041)
import { describe, expect, test } from 'bun:test'
import { generationGuard, startDiagnosticsFeed } from './feed'
import {
  createFrameReader,
  LANGUAGE_SERVERS,
  nuLanguageServer,
} from './servers'

const frame = (value: unknown) => {
  const body = JSON.stringify(value)
  return `Content-Length: ${new TextEncoder().encode(body).length}\r\n\r\n${body}`
}

describe('the declared Nu language server', () => {
  test('is `nu --lsp` with an explicit configuration profile and the workspace root', () => {
    const server = nuLanguageServer({ workspaceRoot: '/ws' })
    expect(server.argv.at(0)).toBe('nu')
    expect(server.argv.at(-1)).toBe('--lsp')
    expect(server.argv).toContain('--no-config-file')
    expect(server).toMatchObject({
      id: 'nu',
      extensions: ['.nu'],
      workspaceRoot: '/ws',
      configuration: { kind: 'none' },
    })
    expect(LANGUAGE_SERVERS('/ws').map((s) => s.id)).toEqual(['nu'])
  })

  test('a declared configuration loads exactly those files, and modules come from the declared path', () => {
    const server = nuLanguageServer({
      workspaceRoot: '/ws',
      config: '/ws/.nu/config.nu',
      envConfig: '/ws/.nu/env.nu',
      includePath: ['/ws/mods', '/ws/lib'],
    })
    expect(server.argv).toEqual([
      'nu',
      '--config',
      '/ws/.nu/config.nu',
      '--env-config',
      '/ws/.nu/env.nu',
      '--include-path',
      '/ws/mods:/ws/lib',
      '--lsp',
    ])
    expect(server.argv).not.toContain('--no-config-file')
  })
})

describe('protocol output stays clean', () => {
  test('startup noise and a split frame never corrupt a message', () => {
    const reader = createFrameReader()
    const a = frame({ id: 1, result: 'é😀' })
    expect(reader.push('welcome to nu\n')).toEqual([])
    expect(reader.push(a.slice(0, 10))).toEqual([])
    expect(
      reader.push(a.slice(10) + 'stray line\n' + frame({ id: 2 })),
    ).toEqual([{ id: 1, result: 'é😀' }, { id: 2 }])
    expect(reader.noise.join('')).toContain('welcome to nu')
    expect(reader.noise.join('')).toContain('stray line')
  })
})

describe('a restart or old findings cannot replace current ones', () => {
  test('findings and completions from the previous server session are dropped, the new session applied', () => {
    const findings = generationGuard()
    const completions = generationGuard()
    expect(findings.accept({ sessionEpoch: 2 }, 1)).toBe(true)
    expect(findings.accept({ sessionEpoch: 3 }, 2)).toBe(true)
    expect(findings.accept({ sessionEpoch: 2 }, 3)).toBe(false)
    expect(findings.accept({ sessionEpoch: 1 }, 4)).toBe(false)
    expect(completions.accept({ sessionEpoch: 3 }, 1)).toBe(true)
    expect(completions.accept({ sessionEpoch: 2 }, 2)).toBe(false)
    expect(completions.accept({ sessionEpoch: 3 }, 0)).toBe(false)
  })

  test('on an unsaved .nu document, old-epoch findings after a restart are not emitted and the text is untouched', async () => {
    const wait = () => new Promise((resolve) => setTimeout(resolve, 0))
    let epoch = 2
    const doc = {
      path: 'draft.nu',
      text: 'ls | each {|x| $x }',
      revision: { scheme: 'seq' as const, value: 1 },
    }
    const listeners = new Set<
      (change: { kind: string; path: string }) => void
    >()
    const sent: unknown[] = []
    const tasks: (() => void)[] = []
    startDiagnosticsFeed({
      language: {
        diagnostics: async ({ requestId }) => ({
          workspaceId: 'w',
          requestId,
          outcome: 'accepted',
          value: {
            revision: doc.revision.value,
            sessionEpoch: epoch,
            full: true,
            findings: [
              {
                id: 'E',
                start: 0,
                end: 2,
                severity: 'error',
                message: `epoch ${epoch}`,
              },
            ],
          },
        }),
      },
      documents: {
        list: () => [doc],
        on: (listener: never) => {
          listeners.add(listener)
          return () => void listeners.delete(listener)
        },
      } as never,
      emit: (message) => sent.push(message),
      timer: { set: (task) => (tasks.push(task), task), clear: () => {} },
    })
    const fire = async () => {
      for (const task of tasks.splice(0)) task()
      await wait()
    }
    await fire()
    expect(sent).toHaveLength(1)
    // The server restarts and answers for the edited text from its old session.
    doc.text += ' | length'
    doc.revision = { scheme: 'seq', value: 2 }
    epoch = 1
    listeners.forEach((l) => l({ kind: 'revised', path: 'draft.nu' }))
    await fire()
    expect(sent).toHaveLength(1)
    expect(doc.text).toBe('ls | each {|x| $x } | length')
  })
})
