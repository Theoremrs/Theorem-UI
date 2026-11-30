// SOURCING: none — bun:test over ./script and ./run with a stub client in the shape of client.ide.run (IDE-042, IDE-045)
import { describe, expect, test } from 'bun:test'
import {
  FakeLive,
  op,
  stubHost,
  testEnvironment,
} from '../environment/test-host'
import { openBody, profileById } from '../terminal/terminal-profile'
import { createRunner } from './run'
import { createDraftRuns, interpreterArgv } from './script'

const METHODS = ['configure', 'start', 'stop', 'subscribe', 'list'] as const

async function setup() {
  const host = stubHost(METHODS.map((name) => op(`run.${name}`)))
  const calls: { name: string; request: Record<string, unknown> }[] = []
  const run: Record<string, unknown> = {}
  let started = 0
  for (const name of METHODS) {
    run[name] = async (request: Record<string, unknown>) => {
      calls.push({ name, request })
      return name === 'start' ? { handle: `h${(started += 1)}` } : {}
    }
  }
  host.client = {
    ...host.client,
    ide: { workspace: host.client.ide.workspace, run },
  } as never
  const { environment } = testEnvironment(host, new FakeLive())
  await environment.settled()
  const runner = createRunner(environment as never)
  return { runner, calls, drafts: createDraftRuns(runner) }
}

const bodyOf = (call?: { request: Record<string, unknown> }) =>
  call?.request.body as { name: string; argv: string[] }

describe('run configurations keep their argv (IDE-045)', () => {
  const tricky = [
    ['bash', '-c', 'echo "$HOME" | grep \'x\' && ls `pwd`; echo $((1+2))'],
    ['nu', '-c', 'ls | where size > 1kb | each {|x| $x.name | str upcase }'],
    ['nu', 'script.nu', '--flag=a b', "it's", '$env.PATH'],
    ['bash', 'script.sh'],
  ]

  test('each argv reaches run.configure element for element, never split, joined or wrapped', async () => {
    const { runner, calls } = await setup()
    for (const [i, argv] of tricky.entries()) {
      await runner.configure({ requestId: `c${i}`, name: `cfg${i}`, argv })
      expect(bodyOf(calls.at(-1))).toEqual({ name: `cfg${i}`, argv })
    }
  })

  test('the selected terminal profile does not enter the argv', () => {
    const nuTerminal = openBody(profileById('Nushell'), 80, 24)
    expect(nuTerminal.argv).toEqual(['nu'])
    const got = interpreterArgv('bash', ['script.sh'])
    expect(got).toEqual({ argv: ['bash', 'script.sh'] })
  })

  test('an interpreter that is a command string is refused rather than split', () => {
    expect(interpreterArgv('bash script.sh', [])).toHaveProperty('refused')
    expect(interpreterArgv('', ['x'])).toHaveProperty('refused')
    expect(interpreterArgv('nu', ['{|x| $x | each {|y| $y}}'])).toEqual({
      argv: ['nu', '{|x| $x | each {|y| $y}}'],
    })
  })
})

describe('source-bound draft runs (IDE-042)', () => {
  test('a run binds the source digest, modules, cwd and profile and sends the source as one argv element', async () => {
    const { drafts, calls } = await setup()
    const source = 'ls | each {|x| $x.name }\n'
    const done = await drafts.start({
      requestId: 'd1',
      source,
      path: 'a.nu',
      modules: ['/ws/mods'],
      cwd: '/ws',
    })
    if (done.outcome !== 'accepted') throw new Error('not accepted')
    expect(done.value.snapshot).toMatchObject({
      interpreter: 'nu',
      path: 'a.nu',
      modules: ['/ws/mods'],
      cwd: '/ws',
      profile: 'none',
      submission: 'run-owner',
    })
    expect(done.value.snapshot.digest).not.toBe('')
    expect(bodyOf(calls.find((c) => c.name === 'configure')).argv).toEqual([
      'nu',
      '--no-config-file',
      '--include-path',
      '/ws/mods',
      '--commands',
      source,
    ])
  })

  test('an earlier result keeps its source identity after the draft is edited and run again', async () => {
    const { drafts } = await setup()
    const first = await drafts.start({ requestId: 'e1', source: 'echo 1' })
    const second = await drafts.start({ requestId: 'e2', source: 'echo 2' })
    if (first.outcome !== 'accepted' || second.outcome !== 'accepted')
      throw new Error('not accepted')
    expect(first.value.snapshot.digest).not.toBe(second.value.snapshot.digest)
    expect(first.value.name).not.toBe(second.value.name)
    expect(drafts.snapshotOf(first.value.handle)).toEqual(first.value.snapshot)
    const again = await drafts.start({ requestId: 'e3', source: 'echo 1' })
    if (again.outcome !== 'accepted') throw new Error('not accepted')
    expect(again.value.snapshot.digest).toBe(first.value.snapshot.digest)
    expect(drafts.list()).toHaveLength(3)
  })

  test('submitting source uses run.configure and run.start only, never a terminal call', async () => {
    const { drafts, calls } = await setup()
    await drafts.start({ requestId: 'f1', source: 'echo 1' })
    expect(calls.map((c) => c.name)).toEqual(['configure', 'start'])
  })

  test('only Nu drafts run from source', async () => {
    const { drafts } = await setup()
    const done = await drafts.start({
      requestId: 'g1',
      source: 'ls',
      interpreter: 'bash',
    })
    expect(done.outcome).toBe('refused')
  })
})
