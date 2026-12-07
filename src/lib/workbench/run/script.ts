// SOURCING: none — logic over ./run (the run owner). Nushell's `nu --commands`, `--include-path`, `--config` and `--no-config-file` flags (nushell.sh book: Scripts, Configuration); `digestOf` is the artifact runtime's canonical digest. The host's `run.configure` takes only `{name, argv}`, so nothing here can send a working directory or a shell string.

import { digestOf } from '../../blocks/artifact-runtime'
import { refused } from '../environment/result'
import type { Completion } from '../environment/result'
import type { Runner } from './run'

/** The interpreters a run configuration may declare; the language is chosen by the declaration, never guessed. */
export type Interpreter = 'bash' | 'nu'

/**
 * The argv of a run configuration: the interpreter first, then each argument as its own element. Nothing is
 * split, joined or quoted, so `$HOME`, pipes, quotes and Nu closures reach the interpreter as written, and
 * no terminal profile is consulted. An interpreter with whitespace is a command string in disguise: refused.
 */
export function interpreterArgv(
  interpreter: string,
  args: readonly string[],
): { argv: string[] } | { refused: string } {
  if (interpreter === '')
    return { refused: 'A run configuration declares its interpreter' }
  if (/\s/.test(interpreter))
    return {
      refused:
        'The interpreter is one program name; arguments go in the argument list',
    }
  return { argv: [interpreter, ...args] }
}

/** What a draft run is bound to. */
export interface SourceSnapshot {
  /** The digest of the exact source text and settings that ran. */
  digest: string
  interpreter: Interpreter
  /** The document the text came from, when it has one. */
  path?: string
  modules: readonly string[]
  /** Recorded as chosen; the host's configure carries no working directory, so the host decides where it runs. */
  cwd?: string
  /** The Nu startup profile: `none` loads no user configuration, otherwise the declared config file. */
  profile: string
  /** Source goes to the run owner; it is never typed into the focused terminal. */
  submission: 'run-owner'
}

export interface DraftRun {
  /** Unique per run, so a later draft never replaces an earlier configuration. */
  name: string
  snapshot: SourceSnapshot
  handle: string
}

/** The argv that runs a Nu source text, whole, in its own `nu` process (never `source` in a shell). */
export function nuDraftArgv(
  source: string,
  modules: readonly string[],
  profile: string,
): string[] {
  return [
    'nu',
    ...(profile === 'none' ? ['--no-config-file'] : ['--config', profile]),
    ...(modules.length ? ['--include-path', modules.join(':')] : []),
    '--commands',
    source,
  ]
}

/**
 * The read-model of source-bound runs, kept beside the run owner: handle to snapshot. An earlier result
 * keeps the identity of the text that produced it after the draft is edited.
 */
export interface DraftRuns {
  start: (request: {
    requestId: string
    source: string
    interpreter?: Interpreter
    path?: string
    modules?: readonly string[]
    cwd?: string
    profile?: string
  }) => Promise<Completion<DraftRun>>
  /** The snapshot a handle ran, whatever the draft says now. */
  snapshotOf: (handle: string) => SourceSnapshot | undefined
  list: () => DraftRun[]
}

export function createDraftRuns(runner: Runner): DraftRuns {
  const runs: DraftRun[] = []
  return {
    async start({
      requestId,
      source,
      interpreter = 'nu',
      path,
      modules = [],
      cwd,
      profile = 'none',
    }) {
      if (interpreter !== 'nu')
        return refused(
          { workspaceId: runner.workspaceId, requestId },
          'unsupported_draft',
          'Only Nu drafts run from source',
        )
      const digest = await digestOf({ source, interpreter, modules, profile })
      const snapshot: SourceSnapshot = {
        digest,
        interpreter,
        ...(path !== undefined ? { path } : {}),
        modules: [...modules],
        ...(cwd !== undefined ? { cwd } : {}),
        profile,
        submission: 'run-owner',
      }
      const name = `draft-${digest.slice(0, 16)}-${runs.length + 1}`
      const configured = await runner.configure({
        requestId: `${requestId}:configure`,
        name,
        argv: nuDraftArgv(source, modules, profile),
      })
      if (configured.outcome !== 'accepted') return configured
      const started = await runner.start({
        requestId: `${requestId}:start`,
        name,
      })
      if (started.outcome !== 'accepted') return started
      const run: DraftRun = { name, snapshot, handle: started.value.handle }
      runs.push(run)
      return { ...started, value: run }
    },
    snapshotOf: (handle) => runs.find((run) => run.handle === handle)?.snapshot,
    list: () => [...runs],
  }
}
