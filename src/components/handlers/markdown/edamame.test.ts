// SOURCING: the launch script run for real by /bin/sh (and bash and zsh where
// they are) over temp files, with a fake `edamame` on a PATH of its own, and
// the pure parts (anchors, endings) against exact values.
//
// What these hold: edamame is started with the file's absolute path as one
// argument whatever the name holds, only when the file is there with the hash
// the app read, and only when the login shell finds edamame; each way it is not
// gives its own exit code.
import { afterAll, describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  EXIT_NOT_HERE,
  EXIT_NOT_INSTALLED,
  anchorFor,
  endingMessage,
  endingOf,
  githubSlug,
  headingSlugs,
  launchArgv,
} from './edamame'

const root = mkdtempSync(join(tmpdir(), 'edamame-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))

const sha = (text: string) => createHash('sha256').update(text).digest('hex')

/** A directory holding a `edamame` that prints each argument it got, NUL-ended, and exits with `code`. */
function fakeEdamame(code = 0): string {
  const bin = mkdtempSync(join(root, 'bin-'))
  const program = join(bin, 'edamame')
  writeFileSync(
    program,
    `#!/bin/sh\nfor a in "$@"; do printf '%s\\0' "$a"; done\nexit ${code}\n`,
  )
  chmodSync(program, 0o755)
  return bin
}

/** A file the host would run as `$SHELL`: `body` is its script, run as /bin/sh would not be asked to. */
function fakeShell(body: string): string {
  const path = join(mkdtempSync(join(root, 'shell-')), 'shell')
  writeFileSync(path, `#!/bin/sh\n${body}\n`)
  chmodSync(path, 0o755)
  return path
}

/** A PATH with the system tools and no edamame. */
const SYSTEM = '/usr/bin:/bin'

async function launch(
  argv: string[],
  {
    path,
    shell,
    home = mkdtempSync(join(root, 'home-')),
  }: { path: string; shell?: string; home?: string },
) {
  const child = Bun.spawn(argv, {
    env: {
      PATH: path,
      HOME: home,
      ...(shell === undefined ? {} : { SHELL: shell }),
    },
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const out = await new Response(child.stdout).text()
  return {
    code: await child.exited,
    args: out === '' ? [] : out.slice(0, -1).split('\0'),
  }
}

function file(name: string, text = 'hello'): { path: string; sha256: string } {
  const dir = mkdtempSync(join(root, 'dir-'))
  const path = join(dir, name)
  writeFileSync(path, text)
  return { path, sha256: sha(text) }
}

const SHELLS = ['/bin/sh', '/bin/bash', '/bin/zsh'].filter((shell) =>
  existsSync(shell),
)

describe('the launch, run by the machine shell', () => {
  for (const shell of SHELLS) {
    test(`${shell}: edamame gets the absolute path as its one argument`, async () => {
      const target = file('Plan.md')
      const bin = fakeEdamame()
      const run = await launch(launchArgv(target), {
        path: `${bin}:${SYSTEM}`,
        shell,
      })
      expect(run).toEqual({ code: 0, args: [target.path] })
    })
  }

  test('with no SHELL the machine shell is /bin/sh', async () => {
    const target = file('Plan.md')
    const run = await launch(launchArgv(target), {
      path: `${fakeEdamame()}:${SYSTEM}`,
    })
    expect(run).toEqual({ code: 0, args: [target.path] })
  })

  test('a heading is opened by its anchor', async () => {
    const target = file('Plan.md')
    const run = await launch(launchArgv({ ...target, anchor: 'details-v2' }), {
      path: `${fakeEdamame()}:${SYSTEM}`,
      shell: '/bin/sh',
    })
    expect(run.args).toEqual([`${target.path}#details-v2`])
  })

  for (const name of [
    'with space.md',
    `it's "quoted".md`,
    'C# Tips.md',
    '-draft.md',
    '$(touch pwned).md',
    'back`tick`.md',
    'semi;colon & amp.md',
    '日本語 ✓.md',
  ]) {
    test(`a name like ${JSON.stringify(name)} is one argument, read by no shell`, async () => {
      const target = file(name)
      const run = await launch(launchArgv(target), {
        path: `${fakeEdamame()}:${SYSTEM}`,
        shell: '/bin/sh',
      })
      expect(run).toEqual({ code: 0, args: [target.path] })
      expect(existsSync(join(process.cwd(), 'pwned'))).toBe(false)
    })
  }

  test('a file that is not there is not here', async () => {
    const target = file('Gone.md')
    const run = await launch(
      launchArgv({ ...target, path: `${target.path}.missing` }),
      { path: `${fakeEdamame()}:${SYSTEM}`, shell: '/bin/sh' },
    )
    expect(run).toEqual({ code: EXIT_NOT_HERE, args: [] })
  })

  test('a file that holds other text than the app read is not here', async () => {
    const target = file('Plan.md', 'on disk')
    const run = await launch(
      launchArgv({ ...target, sha256: sha('as read') }),
      {
        path: `${fakeEdamame()}:${SYSTEM}`,
        shell: '/bin/sh',
      },
    )
    expect(run).toEqual({ code: EXIT_NOT_HERE, args: [] })
  })

  test('a login shell that cannot find edamame says it is not installed', async () => {
    const target = file('Plan.md')
    const run = await launch(launchArgv(target), {
      path: SYSTEM,
      shell: '/bin/sh',
    })
    expect(run).toEqual({ code: EXIT_NOT_INSTALLED, args: [] })
  })

  test("edamame's own exit code is the terminal's", async () => {
    const target = file('Plan.md')
    const run = await launch(launchArgv(target), {
      path: `${fakeEdamame(3)}:${SYSTEM}`,
      shell: '/bin/sh',
    })
    expect(run.code).toBe(3)
  })

  test('the script runs in /bin/sh whatever the login shell is: a shell that reads none of it still finds edamame', async () => {
    const target = file('Plan.md')
    const bin = fakeEdamame()
    // A login shell that would take the script for a syntax error (fish, nushell) is only asked for its PATH.
    const strange = fakeShell(
      `case "$2" in 'printenv PATH') echo "${bin}:${SYSTEM}";; *) echo 'syntax error: unexpected {' >&2; exit 2;; esac`,
    )
    const run = await launch(launchArgv(target), {
      path: SYSTEM,
      shell: strange,
    })
    expect(run).toEqual({ code: 0, args: [target.path] })
  })

  test('the login shell may print noise before its PATH: the last line is the PATH', async () => {
    const target = file('Plan.md')
    const bin = fakeEdamame()
    const noisy = fakeShell(
      `echo 'Welcome back'; echo 'fortune: none'; echo "${bin}:${SYSTEM}"`,
    )
    const run = await launch(launchArgv(target), { path: SYSTEM, shell: noisy })
    expect(run).toEqual({ code: 0, args: [target.path] })
  })

  test('a login shell that fails or prints nothing still works from the rest of the PATH', async () => {
    const target = file('Plan.md')
    for (const broken of [
      fakeShell('exit 1'),
      fakeShell('echo noise >&2; exit 0'),
      '/no/such/shell',
    ]) {
      const run = await launch(launchArgv(target), {
        path: `${fakeEdamame()}:${SYSTEM}`,
        shell: broken,
      })
      expect(run).toEqual({ code: 0, args: [target.path] })
    }
  })

  test('the places edamame is installed are tried when no PATH names them', async () => {
    const target = file('Plan.md')
    const home = mkdtempSync(join(root, 'home-'))
    mkdirSync(join(home, '.cargo', 'bin'), { recursive: true })
    const program = join(home, '.cargo', 'bin', 'edamame')
    writeFileSync(
      program,
      `#!/bin/sh\nfor a in "$@"; do printf '%s\\0' "$a"; done\n`,
    )
    chmodSync(program, 0o755)
    const run = await launch(launchArgv(target), {
      path: SYSTEM,
      shell: fakeShell('exit 1'),
      home,
    })
    expect(run).toEqual({ code: 0, args: [target.path] })
  })

  test('the host is given /bin/sh, the script and the three arguments last', () => {
    const argv = launchArgv({ path: '/a b/c.md', sha256: 'f'.repeat(64) })
    expect(argv.slice(0, 2)).toEqual(['/bin/sh', '-c'])
    expect(argv.slice(-3)).toEqual(['/a b/c.md', 'f'.repeat(64), ''])
  })
})

describe('anchors', () => {
  const NOTE =
    '# Plan\n\n## Details & Notes (v2)\n\ntext\n\n## Next\n\n## Next\n\n> ## Quoted\n\n```\n# not a heading\n```\n'

  test('a heading is slugged as GitHub does, a repeat counted', () => {
    expect(headingSlugs(NOTE)).toEqual([
      { text: 'Plan', slug: 'plan' },
      { text: 'Details & Notes (v2)', slug: 'details--notes-v2' },
      { text: 'Next', slug: 'next' },
      { text: 'Next', slug: 'next-1' },
      { text: 'Quoted', slug: 'quoted' },
    ])
    expect(githubSlug('Crème Brûlée_2 - ok')).toBe('crème-brûlée_2---ok')
  })

  test('a reveal request names the heading, the second of two by its count', () => {
    expect(anchorFor(NOTE, 'Plan.md', '#Details & Notes (v2)')).toBe(
      'details--notes-v2',
    )
    expect(anchorFor(NOTE, 'Plan.md', '#details--notes-v2')).toBe(
      'details--notes-v2',
    )
    expect(anchorFor(NOTE, 'Plan.md', '#Quoted')).toBe('quoted')
  })

  test('no anchor for a block, for a heading the file lacks, or for a name with a #', () => {
    expect(anchorFor(NOTE, 'Plan.md', '#^blk_1')).toBeUndefined()
    // A request that names nothing, or a block, is no heading even when the file has a heading that reads the same.
    const odd = '# ^blk_1\n\n#\n\ntext\n'
    expect(anchorFor(odd, 'Plan.md', '#^blk_1')).toBeUndefined()
    expect(anchorFor(odd, 'Plan.md', '#')).toBeUndefined()
    expect(anchorFor(odd, 'Plan.md', '#   ')).toBeUndefined()
    expect(anchorFor(NOTE, 'Plan.md', '#Missing')).toBeUndefined()
    expect(anchorFor(NOTE, 'Plan.md', undefined)).toBeUndefined()
    expect(anchorFor(NOTE, 'C# Tips.md', '#Plan')).toBeUndefined()
  })
})

describe('what an exit says', () => {
  test('each code has its own words', () => {
    expect(endingOf(EXIT_NOT_HERE)).toEqual({ kind: 'not-here' })
    expect(endingOf(EXIT_NOT_INSTALLED)).toEqual({ kind: 'not-installed' })
    expect(endingOf(2)).toEqual({ kind: 'exited', code: 2 })
    expect(endingMessage({ kind: 'not-installed' }, 'Plan.md')).toBe(
      'edamame is not installed. Install it, then reopen.',
    )
    expect(endingMessage({ kind: 'exited', code: 2 }, 'Plan.md')).toBe(
      'edamame exited with code 2.',
    )
    expect(endingMessage({ kind: 'exited', code: 0 }, 'Plan.md')).toBe(
      'edamame closed Plan.md.',
    )
    expect(endingMessage({ kind: 'not-here' }, 'Plan.md')).toBe(
      'Plan.md is not on this machine, or it changed since it was read. Open it where it lives, or reopen.',
    )
  })
})
