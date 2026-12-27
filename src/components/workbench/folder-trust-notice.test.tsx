// SOURCING: none — bun:test over ./folder-trust-notice with the real folder-trust owner and environment, over ../../lib/workbench/trust/test-trust-host.
import { afterEach, describe, expect, test } from 'bun:test'
import { StrictMode, act } from 'react'
import { held, problem, trustHost } from '@/lib/workbench/trust/test-trust-host'
import type { TrustRecord } from '@/lib/workbench/trust/test-trust-host'
import { PROBLEMS } from '@/lib/workbench/trust/folder-trust'
import {
  buttonNamed,
  cleanup,
  click,
  render,
  waitFor,
} from '../../../test/blocks/render'
import { FolderTrustNotice, visiblePath } from './folder-trust-notice'
import type { TrustSurface } from './folder-trust-notice'

const open: ReturnType<typeof trustHost>[] = []
const host = (initial?: Partial<TrustRecord>, workspaceId?: string) => {
  const made = trustHost(initial, workspaceId)
  open.push(made)
  return made
}
afterEach(async () => {
  await cleanup()
  for (const made of open.splice(0)) made.dispose()
})

const DEMO = '/home/ada/projects/demo'
const AROUND = '/home/ada/projects'

async function show(
  made: ReturnType<typeof trustHost>,
  surface: TrustSurface = 'workspace',
) {
  const view = await render(
    <FolderTrustNotice trust={made.trust} surface={surface} />,
  )
  await waitFor(() => view.container.querySelector('[data-folder-trust]'))
  return view
}

const words = (root: Element) => root.textContent.replace(/\s+/g, ' ')
const press = (element: Element, key: string) =>
  act(async () => {
    element.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }))
  })
const paths = (root: Element) =>
  [...root.querySelectorAll('code')].map((code) => code.textContent)

describe('before an answer', () => {
  test('asks about the exact path, says why and what is off, and focuses nothing', async () => {
    const made = host()
    const focused = document.activeElement
    const { container } = await show(made)
    expect(words(container)).toContain('Do you trust this folder?')
    expect(words(container)).toContain(
      'Language help, run, tests, debug and source control are off.',
    )
    expect(words(container)).toContain('can run code that comes with a folder.')
    expect(paths(container)).toEqual([DEMO])
    expect(buttonNamed(container, 'Trust this folder')).toBeTruthy()
    expect(buttonNamed(container, 'Keep it restricted')).toBeTruthy()
    expect(document.activeElement).toBe(focused)
    expect(container.querySelector('form, [autofocus]')).toBeNull()
    expect(words(container)).not.toMatch(/always trust|is trusted/i)
    // The path each button answers for is its description.
    const trust = buttonNamed(container, 'Trust this folder')!
    expect(
      document.getElementById(trust.getAttribute('aria-describedby')!)!
        .textContent,
    ).toBe(DEMO)
  })

  test('a panel keeps it to one row until asked, then moves focus to the question, not to a button', async () => {
    const made = host()
    const { container } = await show(made, 'diagnostics')
    expect(words(container)).toContain(
      'an empty list does not mean there are no problems.',
    )
    expect(buttonNamed(container, 'Trust this folder')).toBeUndefined()
    const toggle = buttonNamed(container, 'Review trust')!
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    await click(toggle)
    const question = container.querySelector('[role="group"]')!
    expect(document.activeElement).toBe(question)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    await press(question, 'Escape')
    expect(container.querySelector('[role="group"]')).toBeNull()
    expect(document.activeElement).toBe(toggle)
    expect(made.posts()).toEqual([])
  })

  test('writes out characters that would disguise a path', () => {
    expect(visiblePath('/tmp/a\u202Eb\nc')).toBe('/tmp/a\\u{202e}b\\u{a}c')
    expect(visiblePath('/home/ada/ünïcode folder')).toBe(
      '/home/ada/ünïcode folder',
    )
  })
})

describe('answering', () => {
  test('reads as trusted only when the host says so, and returns focus', async () => {
    const made = host()
    const { container } = await show(made)
    const wait = held()
    made.on((call) => (call.method === 'POST' ? wait.response : undefined))
    const trust = buttonNamed(container, 'Trust this folder')!
    trust.focus()
    await click(trust)
    expect(words(container)).toContain('Saving')
    expect(words(container)).toContain('Do you trust this folder?')
    expect(words(container)).not.toContain('This folder is trusted.')
    expect(trust.getAttribute('aria-disabled')).toBe('true')
    await click(trust)
    expect(made.posts()).toHaveLength(1)

    await act(async () =>
      wait.release(
        Response.json({
          path: DEMO,
          trust: 'trusted',
          can_decide: true,
          asked: [],
          language_server: null,
        }),
      ),
    )
    await waitFor(() => words(container).includes('This folder is trusted.'))
    const change = buttonNamed(container, 'Change trust')!
    await waitFor(() => document.activeElement === change)
    expect(container.querySelector('[role="group"]')).toBeNull()
    expect(words(container)).toContain(`Saved. ${DEMO} is trusted.`)
    expect(words(container)).not.toContain('are off')
  })

  test('keeping it restricted can be changed later from the same place', async () => {
    const made = host()
    const { container } = await show(made)
    await click(buttonNamed(container, 'Keep it restricted')!)
    await waitFor(() => words(container).includes('This folder is restricted.'))
    expect(made.posts()[0]!.body).toEqual({ path: DEMO, trusted: false })
    await click(buttonNamed(container, 'Change trust')!)
    expect(buttonNamed(container, 'Keep it restricted')).toBeUndefined()
    await click(buttonNamed(container, 'Trust this folder')!)
    await waitFor(() => words(container).includes('This folder is trusted.'))
    await click(buttonNamed(container, 'Change trust')!)
    await click(buttonNamed(container, 'Restrict this folder')!)
    await waitFor(() => words(container).includes('This folder is restricted.'))
  })

  test('asks for the repository around the folder by its own path', async () => {
    const made = host({
      asked: [
        { path: AROUND, trust: 'unasked' },
        { path: `${DEMO}/vendor/lib`, trust: 'restricted' },
      ],
    })
    const { container } = await show(made)
    expect(paths(container)).toEqual([DEMO, AROUND, `${DEMO}/vendor/lib`])
    expect(words(container)).toContain(
      'Nothing starts until this folder and every repository it depends on, including any around it, are trusted.',
    )
    expect(words(container)).toContain(
      'The repository around it needs an answer too.',
    )
    expect(words(container)).toContain('A folder inside this one')
    expect(words(container)).not.toContain('A repository inside')
    const row = (path: string) =>
      container.querySelector(`[data-folder-path="${path}"]`)!
    await click(buttonNamed(row(DEMO), 'Trust this folder')!)
    await waitFor(() => words(row(DEMO)).includes('trusted'))
    // The repository around it still waits: nothing reads as ready to start.
    expect(words(container)).toContain(
      'The repository around this folder needs your answer.',
    )
    expect(words(container)).toContain('source control are off.')
    expect(words(container)).not.toContain('This folder is trusted.')
    await waitFor(
      () => document.activeElement?.getAttribute('role') === 'group',
    )
    await click(buttonNamed(row(AROUND), 'Keep it restricted')!)
    await waitFor(() => words(container).includes('Change trust'))
    expect(made.posts().map((call) => call.body)).toEqual([
      { path: DEMO, trusted: true },
      { path: AROUND, trusted: false },
    ])
  })

  test('announces the saved state even when trusting an asked folder removes it from the record', async () => {
    const made = host({
      trust: 'trusted',
      asked: [
        { path: AROUND, trust: 'unasked', reason: 'enclosing_repository' },
      ],
    })
    const { container } = await show(made)
    const row = container.querySelector(`[data-folder-path="${AROUND}"]`)!
    await click(buttonNamed(row, 'Trust this folder')!)
    await waitFor(() => words(container).includes('This folder is trusted.'))
    expect(container.querySelector('p[role="status"]')!.textContent).toBe(
      `Saved. ${AROUND} is trusted.`,
    )
  })

  test.each(['workspace', 'terminal'] as const)(
    'on %s, 409 folder_changed with a real path switch keeps the message and open question, then a second switch clears it',
    async (surface) => {
      const made = host({ path: '/work/a', trust: 'unasked' })
      const { container } = await show(made, surface)
      if (surface !== 'workspace') {
        await click(buttonNamed(container, 'Review trust')!)
      }
      made.on((call) => {
        if (call.method !== 'POST') return undefined
        made.record.path = '/work/b'
        made.record.trust = 'unasked'
        made.record.asked = []
        return problem(409, 'folder_changed', { path: '/work/b' })
      })

      await click(buttonNamed(container, 'Trust this folder')!)
      await waitFor(() => paths(container)[0] === '/work/b')
      expect(container.querySelector('[role="group"]')).not.toBeNull()
      expect(words(container)).toContain(PROBLEMS.changed)
      expect(container.querySelector('p[role="status"]')!.textContent).toBe(
        PROBLEMS.changed,
      )

      // A later second folder switch must clear the carried folder_changed message.
      made.on(() => undefined)
      made.record.path = '/work/c'
      made.record.trust = 'unasked'
      await act(async () => {
        await made.trust.refresh()
      })
      expect(words(container)).not.toContain(PROBLEMS.changed)
      expect(container.querySelector('p[role="status"]')!.textContent).toBe('')
      if (surface === 'workspace') {
        expect(paths(container)[0]).toBe('/work/c')
      } else {
        expect(container.querySelector('[role="group"]')).toBeNull()
        await click(buttonNamed(container, 'Review trust')!)
        expect(paths(container)[0]).toBe('/work/c')
        expect(words(container)).not.toContain(PROBLEMS.changed)
      }
    },
  )

  test('a folder that changed is read again and asked again', async () => {
    const made = host()
    const { container } = await show(made)
    made.on((call) =>
      call.method === 'POST' ? problem(409, 'folder_changed') : undefined,
    )
    const before = made.reads().length
    await click(buttonNamed(container, 'Trust this folder')!)
    await waitFor(() => words(container).includes(PROBLEMS.changed))
    expect(made.reads().length).toBeGreaterThan(before)
    expect(words(container)).toContain('Do you trust this folder?')
    expect(buttonNamed(container, 'Trust this folder')).toBeTruthy()
  })

  test('someone who may not decide gets an explanation and no button to press', async () => {
    const made = host({ can_decide: false })
    const { container } = await show(made)
    expect(words(container)).toContain(
      'The signed-in person has to decide this.',
    )
    expect(paths(container)).toEqual([DEMO])
    expect(
      [...container.querySelectorAll('button')].map((button) =>
        button.textContent.trim(),
      ),
    ).toEqual(['Hide'])
  })
})

describe('other hosts and failures', () => {
  test('an older host shows nothing and does not append an announcer', async () => {
    const made = trustHost()
    open.push(made)
    made.on((call) =>
      call.url.endsWith('/checkout/trust') ? problem(404) : undefined,
    )
    const { container } = await render(
      <FolderTrustNotice trust={made.trust} surface="workspace" />,
    )
    await waitFor(() => made.trust.snapshot().status === 'unsupported')
    expect(container.innerHTML).toBe('')
    expect(
      Boolean(document.querySelector('[data-folder-trust-announcer]')),
    ).toBe(false)
  })

  test('a repository inside the folder does not say everything is off, and stays neutral without blocks_folder', async () => {
    const made = host({
      trust: 'trusted',
      asked: [{ path: `${DEMO}/vendor/lib`, trust: 'unasked' }],
    })
    const { container } = await show(made, 'terminal')
    expect(words(container)).toContain('Another folder needs your answer.')
    expect(words(container)).toContain(
      'Some things may stay off until it is trusted.',
    )
    expect(words(container)).not.toContain('still work')
    expect(words(container)).not.toContain('source control are off')
  })

  test('on an older host without blocks_folder, starts_here and missing reasons stay neutral and keep diagnostics caution', async () => {
    for (const [path, reason] of [
      [`${DEMO}/vendor/lib`, 'starts_here'],
      [`${DEMO}/vendor/lib`, undefined],
      ['/home/ada/elsewhere/other', 'starts_here'],
      ['/home/ada/elsewhere/other', undefined],
    ] as const) {
      const made = host({
        trust: 'trusted',
        asked: [{ path, trust: 'unasked', ...(reason ? { reason } : {}) }],
      })
      const ws = await show(made, 'workspace')
      expect(words(ws.container)).toContain(
        'Some things may stay off until it is trusted.',
      )
      expect(words(ws.container)).not.toContain('still work')
      await cleanup()

      const diag = await show(made, 'diagnostics')
      expect(words(diag.container)).toContain(
        'Some things may stay off until it is trusted, so an empty list may not mean there are no problems.',
      )
      expect(words(diag.container)).not.toContain('still work')
      await cleanup()
    }
  })

  test('a restriction that could not be saved reads as restricted, warns, and saves again', async () => {
    const made = host()
    const { container } = await show(made)
    made.on((call) => {
      if (!call.body) return undefined
      made.record.trust = 'restricted'
      return problem(500, 'folder_restriction_unsaved')
    })
    await click(buttonNamed(container, 'Keep it restricted')!)
    await waitFor(() => buttonNamed(container, 'Save again'))
    expect(words(container)).toContain('This folder is restricted.')
    expect(words(container)).toContain('may not survive a restart')
    expect(words(container)).not.toContain('is trusted')
    expect(words(container)).not.toContain('folder_restriction_unsaved')
    // The warning stays when the question is closed.
    await click(buttonNamed(container, 'Hide')!)
    expect(words(container)).toContain('may not survive a restart')
    await click(buttonNamed(container, 'Change trust')!)
    made.on(() => undefined)
    await click(buttonNamed(container, 'Save again')!)
    await waitFor(() => !words(container).includes('may not survive a restart'))
    expect(buttonNamed(container, 'Save again')).toBeFalsy()
    expect(words(container)).toContain('This folder is restricted.')
  })

  test('a trust that could not be saved keeps the earlier state', async () => {
    const made = host()
    const { container } = await show(made)
    made.on((call) =>
      call.body ? problem(500, 'folder_trust_unavailable') : undefined,
    )
    await click(buttonNamed(container, 'Trust this folder')!)
    await waitFor(() => words(container).includes(PROBLEMS.storage))
    expect(words(container)).toContain('Do you trust this folder?')
    expect(words(container)).not.toContain('may not survive a restart')
    expect(buttonNamed(container, 'Save again')).toBeFalsy()
  })

  const OTHER = '/home/ada/elsewhere/other'
  const NEUTRAL = 'Theorem asks about this folder too.'

  test.each([
    ['submodule_parent', 'This repository keeps the Git data of a submodule.'],
    ['main_repository', 'A linked worktree belongs to this repository.'],
    [
      'git_directory',
      'A folder\u2019s .git entry points to this Git directory.',
    ],
    ['starts_here', 'Something you tried to start would run in this folder.'],
    [
      'enclosing_repository',
      'This repository is around another folder that needs trust.',
    ],
    [undefined, NEUTRAL],
    ['a_reason_from_later', NEUTRAL],
    ['toString', NEUTRAL],
  ])('says why a folder listed as %s is asked about', async (reason, said) => {
    const made = host({
      trust: 'trusted',
      asked: [{ path: OTHER, trust: 'unasked', reason }],
    })
    const { container } = await show(made)
    const row = container.querySelector(`[data-folder-path="${OTHER}"]`)!
    expect(words(row)).toContain(said)
    if (reason) expect(words(container)).not.toContain(reason)
    // The reason is read with the path by each button for that folder.
    const button = buttonNamed(row, 'Trust this folder')!
    const described = button
      .getAttribute('aria-describedby')!
      .split(' ')
      .map((part) => document.getElementById(part)!.textContent)
    expect(described).toEqual([OTHER, said])
    // Without blocks_folder, only known dependencies block everything; starts_here and missing/unknown stay neutral.
    const needed = [
      'main_repository',
      'git_directory',
      'submodule_parent',
      'enclosing_repository',
    ].includes(reason ?? '')
    expect(words(container)).toContain(
      needed
        ? 'Language help, run, tests, debug and source control are off.'
        : 'Some things may stay off until it is trusted.',
    )
    expect(words(container)).not.toContain('still work')
    expect(words(container).includes('Nothing starts until')).toBe(needed)
  })

  test.each([
    ['submodule_parent', 'This repository keeps the Git data of a submodule.'],
    ['main_repository', 'A linked worktree belongs to this repository.'],
    [
      'git_directory',
      'A folder\u2019s .git entry points to this Git directory.',
    ],
    [
      'enclosing_repository',
      'This repository is around another folder that needs trust.',
    ],
  ] as const)(
    'a nested %s repository with blocks_folder: false says this folder still works and only what runs in or depends on it is off',
    async (reason, said) => {
      const nested = `${DEMO}/vendor/repo`
      const made = host({
        trust: 'trusted',
        asked: [
          { path: nested, trust: 'unasked', reason, blocks_folder: false },
        ],
      })
      const { container } = await show(made)
      expect(words(container)).toContain('Another folder needs your answer.')
      expect(words(container)).toContain(
        'Language help, run, tests, debug and source control still work in this folder.',
      )
      expect(words(container)).toContain(
        'What would run in or depend on that folder stays off until it is trusted.',
      )
      expect(words(container)).not.toContain('are off')
      expect(words(container)).not.toContain('Nothing starts until')
      const row = container.querySelector(`[data-folder-path="${nested}"]`)!
      expect(words(row)).toContain('A folder inside this one')
      expect(words(row)).toContain(said)
      expect(words(container)).not.toContain(reason)
      await cleanup()

      const diagnostics = await show(made, 'diagnostics')
      expect(words(diagnostics.container)).toContain(
        'Language help still works in this folder.',
      )
      expect(words(diagnostics.container)).toContain(
        'What would run in or depend on that folder stays off until it is trusted.',
      )
      expect(words(diagnostics.container)).not.toContain('Language help is off')
      expect(words(diagnostics.container)).not.toContain(
        'an empty list does not mean there are no problems.',
      )
    },
  )

  test.each([
    'git_directory',
    'main_repository',
    'submodule_parent',
    'enclosing_repository',
  ] as const)(
    'an inside %s repository with blocks_folder: true blocks the opened folder and keeps diagnostics warning',
    async (reason) => {
      const inside = `${DEMO}/.bare`
      const made = host({
        trust: 'trusted',
        asked: [
          { path: inside, trust: 'unasked', reason, blocks_folder: true },
        ],
      })
      const { container } = await show(made)
      expect(words(container)).toContain(
        'Language help, run, tests, debug and source control are off.',
      )
      expect(words(container)).toContain('Nothing starts until')
      expect(words(container)).not.toContain('still work in this folder')
      await cleanup()

      const diagnostics = await show(made, 'diagnostics')
      expect(words(diagnostics.container)).toContain(
        'Language help is off, so an empty list does not mean there are no problems.',
      )
    },
  )

  test('an unanswered folder with an inside blocks_folder: true dependency says a repository it depends on needs an answer too', async () => {
    const made = host({
      asked: [
        {
          path: `${DEMO}/.bare`,
          trust: 'unasked',
          reason: 'git_directory',
          blocks_folder: true,
        },
      ],
    })
    const { container } = await show(made)
    expect(words(container)).toContain(
      'A repository it depends on needs an answer too.',
    )
    expect(words(container)).toContain('Nothing starts until')
  })

  test('blocks_folder: true blocks even when reason is starts_here, and blocks_folder: false unblocks around and elsewhere', async () => {
    const blockingStart = host({
      trust: 'trusted',
      asked: [
        {
          path: `${DEMO}/sub`,
          trust: 'unasked',
          reason: 'starts_here',
          blocks_folder: true,
        },
      ],
    })
    const v1 = await show(blockingStart)
    expect(words(v1.container)).toContain(
      'Language help, run, tests, debug and source control are off.',
    )
    expect(words(v1.container)).toContain('Nothing starts until')
    await cleanup()

    const nonBlockingElsewhere = host({
      trust: 'trusted',
      asked: [
        {
          path: OTHER,
          trust: 'unasked',
          reason: 'main_repository',
          blocks_folder: false,
        },
      ],
    })
    const v2 = await show(nonBlockingElsewhere)
    expect(words(v2.container)).toContain(
      'Language help, run, tests, debug and source control still work in this folder.',
    )
    expect(words(v2.container)).toContain(
      'What would run in or depend on that folder stays off until it is trusted.',
    )
    expect(words(v2.container)).not.toContain('Nothing starts until')
    await cleanup()

    const nonBlockingAround = host({
      trust: 'trusted',
      asked: [
        {
          path: AROUND,
          trust: 'unasked',
          reason: 'starts_here',
          blocks_folder: false,
        },
      ],
    })
    const v3 = await show(nonBlockingAround)
    expect(words(v3.container)).toContain(
      'A folder around this one needs your answer.',
    )
    expect(words(v3.container)).toContain(
      'Language help, run, tests, debug and source control still work in this folder.',
    )
    expect(words(v3.container)).toContain(
      'What would run from there stays off until it is trusted.',
    )
    expect(words(v3.container)).not.toContain('The repository around')
    expect(words(v3.container)).not.toContain('Nothing starts until')
  })

  test.each([
    'git_directory',
    'main_repository',
    'submodule_parent',
    'enclosing_repository',
  ] as const)(
    'on an older host without blocks_folder, an inside %s uses neutral words and keeps the diagnostics caution',
    async (reason) => {
      const inside = `${DEMO}/.bare`
      const made = host({
        trust: 'trusted',
        asked: [{ path: inside, trust: 'unasked', reason }],
      })
      const { container } = await show(made)
      expect(words(container)).toContain(
        'Some things may stay off until it is trusted.',
      )
      expect(words(container)).not.toContain('still work in this folder')
      await cleanup()

      const diagnostics = await show(made, 'diagnostics')
      expect(words(diagnostics.container)).toContain(
        'Some things may stay off until it is trusted, so an empty list may not mean there are no problems.',
      )
      expect(words(diagnostics.container)).not.toContain(
        'Language help still works',
      )
    },
  )

  test('a plain parent folder (starts_here, around) is called a folder around this one, not a repository', async () => {
    const made = host({
      trust: 'trusted',
      asked: [{ path: AROUND, trust: 'unasked', reason: 'starts_here' }],
    })
    const { container } = await show(made)
    expect(words(container)).toContain(
      'A folder around this one needs your answer.',
    )
    expect(words(container)).toContain('A folder around this one: not answered')
    expect(words(container)).not.toContain('The repository around this folder')
    // Without blocks_folder, stays cautious for around placement.
    expect(words(container)).toContain(
      'Language help, run, tests, debug and source control are off.',
    )
    await cleanup()

    const restricted = host({
      trust: 'trusted',
      asked: [{ path: AROUND, trust: 'restricted', reason: 'starts_here' }],
    })
    const view = await show(restricted)
    expect(words(view.container)).toContain(
      'A folder around this one is restricted.',
    )
    expect(words(view.container)).not.toContain(
      'The repository around this folder',
    )
  })

  test('a restricted opened folder stays blocked even when every asked entry has blocks_folder: false', async () => {
    const made = host({
      trust: 'restricted',
      asked: [
        {
          path: `${DEMO}/vendor/super`,
          trust: 'unasked',
          reason: 'submodule_parent',
          blocks_folder: false,
        },
      ],
    })
    const ws = await show(made, 'workspace')
    expect(words(ws.container)).toContain(
      'Language help, run, tests, debug and source control are off.',
    )
    expect(words(ws.container)).not.toContain('still work')
    await cleanup()

    const diag = await show(made, 'diagnostics')
    expect(words(diag.container)).toContain(
      'Language help is off, so an empty list does not mean there are no problems.',
    )
    expect(words(diag.container)).not.toContain('still work')
  })

  test('does not treat a sibling folder with a shared prefix as around or inside', async () => {
    const sibling = `${DEMO}-other`
    const made = host({
      trust: 'trusted',
      asked: [
        {
          path: sibling,
          trust: 'unasked',
          reason: 'starts_here',
          blocks_folder: false,
        },
      ],
    })
    const { container } = await show(made)
    const row = container.querySelector(`[data-folder-path="${sibling}"]`)!
    expect(words(row)).toContain('Another folder: not answered')
    expect(words(row)).not.toContain('A folder inside this one')
    expect(words(row)).not.toContain('around this')
    expect(words(container)).toContain(
      'Language help, run, tests, debug and source control still work in this folder.',
    )
  })

  test('uses plural wording for multiple starts_here or unknown-reason folders', async () => {
    const starts = host({
      trust: 'trusted',
      asked: [
        {
          path: `${DEMO}/a`,
          trust: 'unasked',
          reason: 'starts_here',
          blocks_folder: false,
        },
        {
          path: `${DEMO}/b`,
          trust: 'unasked',
          reason: 'starts_here',
          blocks_folder: false,
        },
      ],
    })
    const v1 = await show(starts)
    expect(words(v1.container)).toContain(
      'What would run from those folders stays off until they are trusted.',
    )
    await cleanup()

    const unknown = host({
      trust: 'trusted',
      asked: [
        { path: `${OTHER}/a`, trust: 'unasked' },
        { path: `${OTHER}/b`, trust: 'unasked' },
      ],
    })
    const v2 = await show(unknown)
    expect(words(v2.container)).toContain(
      'Some things may stay off until they are trusted.',
    )
  })

  test('an unanswered folder does not treat a nested dependency with blocks_folder: false as blocking the opened folder', async () => {
    const made = host({
      asked: [
        {
          path: `${DEMO}/vendor/super`,
          trust: 'unasked',
          reason: 'submodule_parent',
          blocks_folder: false,
        },
      ],
    })
    const { container } = await show(made)
    expect(words(container)).not.toContain(
      'A repository it depends on needs an answer too.',
    )
    expect(words(container)).not.toContain('Nothing starts until')
  })

  test('two untrusted nested folders with blocks_folder: false name them in the plural while keeping this folder on', async () => {
    const made = host({
      trust: 'trusted',
      asked: [
        {
          path: `${DEMO}/vendor/sub`,
          trust: 'unasked',
          reason: 'starts_here',
          blocks_folder: false,
        },
        {
          path: `${DEMO}/vendor/super`,
          trust: 'unasked',
          reason: 'submodule_parent',
          blocks_folder: false,
        },
      ],
    })
    const { container } = await show(made)
    expect(words(container)).toContain(
      'Language help, run, tests, debug and source control still work in this folder.',
    )
    expect(words(container)).toContain(
      'What would run in or depend on those folders stays off until they are trusted.',
    )
    expect(words(container)).not.toContain('are off')
  })

  test.each([
    ['editor', 'Language help, reading and editing still work in this folder.'],
    ['terminal', 'This folder and the terminal still work.'],
    ['review', 'Source control still works in this folder.'],
    ['debug', 'Debugging still works in this folder.'],
  ] as const)(
    'on %s, a restricted nested dependency with blocks_folder: false says what still works and what stays off',
    async (surface, stillOn) => {
      const made = host({
        trust: 'trusted',
        asked: [
          {
            path: `${DEMO}/vendor/super`,
            trust: 'restricted',
            reason: 'submodule_parent',
            blocks_folder: false,
          },
        ],
      })
      const { container } = await show(made, surface)
      expect(words(container)).toContain('Another folder is restricted.')
      expect(words(container)).toContain(stillOn)
      expect(words(container)).toContain(
        'What would run in or depend on that folder stays off until it is trusted.',
      )
      expect(words(container)).not.toMatch(/is off|are off/)
    },
  )

  test('a linked worktree keeps the diagnostics warning until its repository is trusted', async () => {
    const made = host({
      trust: 'trusted',
      asked: [{ path: OTHER, trust: 'unasked', reason: 'main_repository' }],
    })
    const { container } = await show(made, 'diagnostics')
    expect(words(container)).toContain(
      'an empty list does not mean there are no problems.',
    )
  })

  test('an unanswered folder names what it depends on as waiting too', async () => {
    const made = host({
      asked: [{ path: OTHER, trust: 'unasked', reason: 'git_directory' }],
    })
    const { container } = await show(made)
    expect(words(container)).toContain(
      'A repository it depends on needs an answer too.',
    )
    expect(words(container)).not.toContain('The repository around it')
  })

  test.each([
    ['unasked', 'Trust this folder'],
    ['trusted', 'Restrict this folder'],
  ] as const)(
    'announces who can answer when a caller may not, on a %s folder',
    async (trust, name) => {
      const made = host({ trust })
      const { container } = await show(made)
      made.on((call) => {
        if (call.method !== 'POST') return undefined
        made.record.can_decide = false
        return problem(403, 'folder_trust_needs_person')
      })
      if (trust === 'trusted')
        await click(buttonNamed(container, 'Change trust')!)
      await click(buttonNamed(container, name)!)
      await waitFor(() => !buttonNamed(container, name))
      expect(container.querySelector('p[role="status"]')!.textContent).toBe(
        'Nothing was saved. The signed-in person has to decide this. Ask them to open this workspace and answer.',
      )
    },
  )

  test('several strips on one page announce a refused start once', async () => {
    const made = host({ trust: 'trusted' })
    const strips = (surfaces: TrustSurface[]) => (
      <>
        {surfaces.map((surface) => (
          <FolderTrustNotice
            key={surface}
            trust={made.trust}
            surface={surface}
          />
        ))}
      </>
    )
    const first: TrustSurface[] = ['editor', 'terminal', 'diagnostics']
    const { container, rerender } = await render(strips(first))
    await waitFor(
      () => container.querySelectorAll('[data-folder-trust]').length === 3,
    )
    const regions = () => [
      ...document.querySelectorAll('[role="status"], [aria-live]'),
    ]
    const before = new Map(
      regions().map((region) => [region, region.textContent]),
    )
    // Every write to the page's region is one more thing a screen reader says.
    let writes = 0
    const watcher = new MutationObserver((records) => {
      writes += records.length
    })
    watcher.observe(document.querySelector('[data-folder-trust-announcer]')!, {
      childList: true,
    })
    made.on((call) => {
      if (call.url !== '/api/start') return undefined
      made.record.asked = [{ path: AROUND, trust: 'unasked' }]
      return problem(409, 'folder_restricted', {
        path: AROUND,
        trust: 'unasked',
      })
    })
    await act(async () => {
      await made.sdkFetch()('/api/start', { method: 'POST' })
    })
    await waitFor(
      () => container.querySelectorAll('[role="group"]').length === 3,
    )
    expect(
      regions()
        .filter((region) => region.textContent !== (before.get(region) ?? ''))
        .map((region) => region.textContent),
    ).toEqual([`Not started. Answer for ${AROUND} to turn this on.`])
    // A panel opened afterwards does not say it again.
    await rerender(strips([...first, 'review']))
    await waitFor(
      () => container.querySelectorAll('[role="group"]').length === 4,
    )
    await act(async () => {})
    expect(writes).toBe(1)
    watcher.disconnect()
    // The page's region goes with the last strip.
    await cleanup()
    expect(
      Boolean(document.querySelector('[data-folder-trust-announcer]')),
    ).toBe(false)
  })

  test('a later refusal after answering the first is announced once, and not repeated', async () => {
    const made = host({ trust: 'trusted' })
    const strips = (
      surfaces: TrustSurface[],
      extra?: ReturnType<typeof trustHost>,
    ) => (
      <>
        {surfaces.map((surface) => (
          <FolderTrustNotice
            key={surface}
            trust={made.trust}
            surface={surface}
          />
        ))}
        {extra && <FolderTrustNotice trust={extra.trust} surface="workspace" />}
      </>
    )
    const { container, rerender } = await render(
      strips(['editor', 'diagnostics']),
    )
    await waitFor(
      () => container.querySelectorAll('[data-folder-trust]').length === 2,
    )
    const region = document.querySelector('[data-folder-trust-announcer]')!
    const spoken: string[] = []
    const watcher = new MutationObserver(() => {
      if (region.textContent) spoken.push(region.textContent)
    })
    watcher.observe(region, { childList: true })

    let refused = { path: AROUND, trust: 'unasked' as const }
    made.on((call) => {
      if (call.url !== '/api/start') return undefined
      made.record.asked = [refused]
      return problem(409, 'folder_restricted', refused)
    })

    // First refusal: announced once across both strips.
    await act(async () => {
      await made.sdkFetch()('/api/start', { method: 'POST' })
    })
    await waitFor(
      () => container.querySelectorAll('[role="group"]').length === 2,
    )
    expect(spoken).toEqual([
      `Not started. Answer for ${AROUND} to turn this on.`,
    ])

    // Answer for the refused folder: clears the live region for later refusals.
    const row = container.querySelector(`[data-folder-path="${AROUND}"]`)!
    await click(buttonNamed(row, 'Keep it restricted')!)
    await waitFor(() => made.trust.snapshot().raised === undefined)
    expect(region.textContent).toBe('')

    // A later refusal for another folder must be announced once.
    const secondPath = `${DEMO}/vendor/lib`
    refused = { path: secondPath, trust: 'unasked' }
    await act(async () => {
      await made.sdkFetch()('/api/start', { method: 'POST' })
    })
    await waitFor(
      () => container.querySelectorAll('[role="group"]').length === 2,
    )
    expect(spoken).toEqual([
      `Not started. Answer for ${AROUND} to turn this on.`,
      `Not started. Answer for ${secondPath} to turn this on.`,
    ])

    // Mounting another strip does not repeat that refusal.
    await rerender(strips(['editor', 'diagnostics', 'review']))
    await waitFor(
      () => container.querySelectorAll('[role="group"]').length === 3,
    )
    await act(async () => {})
    expect(spoken).toHaveLength(2)

    // Answering the second folder and hitting a refusal for that same folder announces again.
    const secondRow = container.querySelector(
      `[data-folder-path="${secondPath}"]`,
    )!
    await click(buttonNamed(secondRow, 'Keep it restricted')!)
    await waitFor(() => made.trust.snapshot().raised === undefined)
    expect(region.textContent).toBe('')

    await act(async () => {
      await made.sdkFetch()('/api/start', { method: 'POST' })
    })
    await waitFor(
      () => container.querySelectorAll('[role="group"]').length === 3,
    )
    expect(spoken).toEqual([
      `Not started. Answer for ${AROUND} to turn this on.`,
      `Not started. Answer for ${secondPath} to turn this on.`,
      `Not started. Answer for ${secondPath} to turn this on.`,
    ])

    // Another workspace with no refusal does not wipe this workspace's live announcement.
    const other = host({ path: '/home/ada/other', trust: 'trusted' }, 'w2')
    await rerender(strips(['editor', 'diagnostics', 'review'], other))
    await waitFor(() => other.trust.snapshot().status === 'ready')
    expect(
      document.querySelector('[data-folder-trust-announcer]')!.textContent,
    ).toBe(`Not started. Answer for ${secondPath} to turn this on.`)
    watcher.disconnect()
  })

  test('a host that trusts every folder shows nothing to change', async () => {
    const made = host({ trust: 'trusted', can_decide: false })
    const { container } = await render(
      <FolderTrustNotice trust={made.trust} surface="workspace" />,
    )
    await waitFor(() => made.trust.snapshot().status === 'ready')
    expect(container.innerHTML).toBe('')
  })

  test('a workspace with no folder says so in plain words, once', async () => {
    const made = trustHost()
    open.push(made)
    made.on((call) =>
      call.url.endsWith('/checkout/trust')
        ? problem(409, 'folder_unavailable')
        : undefined,
    )
    const { container } = await show(made)
    expect(words(container)).toContain(
      'No folder is bound to this workspace yet',
    )
    expect(words(container)).not.toContain('folder_unavailable')
    expect(container.querySelector('button')).toBeNull()
    await cleanup()
    const panel = await render(
      <FolderTrustNotice trust={made.trust} surface="terminal" />,
    )
    expect(panel.container.innerHTML).toBe('')
  })

  test('a failed read offers another go and claims nothing', async () => {
    const made = trustHost()
    open.push(made)
    made.on(() => problem(500, 'folder_trust_unavailable'))
    const { container } = await show(made)
    expect(words(container)).toContain(
      'could not check whether this folder is trusted.',
    )
    made.on(() => undefined)
    await click(buttonNamed(container, 'Try again')!)
    await waitFor(() => words(container).includes('Do you trust this folder?'))
  })

  test('a refused start opens the question for the folder it names', async () => {
    const made = host({ trust: 'trusted' })
    const { container } = await show(made, 'terminal')
    expect(container.querySelector('[role="group"]')).toBeNull()
    made.on((call) => {
      if (call.url !== '/api/start') return undefined
      made.record.asked = [{ path: AROUND, trust: 'unasked' }]
      return problem(409, 'folder_restricted', {
        path: AROUND,
        trust: 'unasked',
      })
    })
    await act(async () => {
      await made.sdkFetch()('/api/start', { method: 'POST' })
    })
    await waitFor(() => container.querySelector('[role="group"]'))
    expect(paths(container)).toContain(AROUND)
    expect(words(document.body)).toContain(`Not started. Answer for ${AROUND}`)
    expect(document.activeElement?.getAttribute('role')).not.toBe('group')
  })

  test('keeps the refusal announcement when mounted under React StrictMode', async () => {
    const made = host({ trust: 'trusted' })
    await waitFor(() => made.trust.snapshot().status === 'ready')
    made.on((call) => {
      if (call.url !== '/api/start') return undefined
      made.record.asked = [{ path: AROUND, trust: 'unasked' }]
      return problem(409, 'folder_restricted', {
        path: AROUND,
        trust: 'unasked',
      })
    })
    await made.sdkFetch()('/api/start', { method: 'POST' })
    await waitFor(() => made.trust.snapshot().raised?.path === AROUND)

    // Single strip under StrictMode.
    await render(
      <StrictMode>
        <FolderTrustNotice trust={made.trust} surface="editor" />
      </StrictMode>,
    )
    await waitFor(
      () =>
        document.querySelector('[data-folder-trust-announcer]')?.textContent ===
        `Not started. Answer for ${AROUND} to turn this on.`,
    )
    await cleanup()

    // Two sibling strips under StrictMode.
    await render(
      <StrictMode>
        <FolderTrustNotice trust={made.trust} surface="editor" />
        <FolderTrustNotice trust={made.trust} surface="diagnostics" />
      </StrictMode>,
    )
    await waitFor(
      () =>
        document.querySelector('[data-folder-trust-announcer]')?.textContent ===
        `Not started. Answer for ${AROUND} to turn this on.`,
    )
    await cleanup()

    // StrictMode mount while another workspace keeps the shared announcer element in the DOM.
    const other = host({ path: '/home/ada/other', trust: 'trusted' }, 'w2')
    const { rerender } = await render(
      <FolderTrustNotice trust={other.trust} surface="workspace" />,
    )
    await waitFor(() => document.querySelector('[data-folder-trust-announcer]'))
    await rerender(
      <>
        <FolderTrustNotice trust={other.trust} surface="workspace" />
        <StrictMode>
          <FolderTrustNotice trust={made.trust} surface="editor" />
        </StrictMode>
      </>,
    )
    await waitFor(
      () =>
        document.querySelector('[data-folder-trust-announcer]')?.textContent ===
        `Not started. Answer for ${AROUND} to turn this on.`,
    )
  })

  test('unmounting a workspace clears its refusal text while another workspace stays mounted', async () => {
    const first = host({ trust: 'trusted' }, 'w1')
    const second = host({ path: '/home/ada/other', trust: 'trusted' }, 'w2')
    const pair = (showFirst: boolean) => (
      <>
        {showFirst && (
          <FolderTrustNotice key="w1" trust={first.trust} surface="workspace" />
        )}
        <FolderTrustNotice key="w2" trust={second.trust} surface="workspace" />
      </>
    )
    const { container, rerender } = await render(pair(true))
    await waitFor(
      () => container.querySelectorAll('[data-folder-trust]').length === 2,
    )
    first.on((call) => {
      if (call.url !== '/api/start') return undefined
      first.record.asked = [{ path: AROUND, trust: 'unasked' }]
      return problem(409, 'folder_restricted', {
        path: AROUND,
        trust: 'unasked',
      })
    })
    await act(async () => {
      await first.sdkFetch()('/api/start', { method: 'POST' })
    })
    await waitFor(
      () =>
        document.querySelector('[data-folder-trust-announcer]')?.textContent ===
        `Not started. Answer for ${AROUND} to turn this on.`,
    )
    await rerender(pair(false))
    expect(
      document.querySelector('[data-folder-trust-announcer]')!.textContent,
    ).toBe('')
  })

  test('a second refusal for the same path clears first and re-announces on the next tick', async () => {
    const made = host({ trust: 'trusted' })
    const { container } = await show(made, 'terminal')
    const region = document.querySelector('[data-folder-trust-announcer]')!
    const transitions: string[] = []
    const watcher = new MutationObserver(() => {
      transitions.push(region.textContent)
    })
    watcher.observe(region, { childList: true })

    made.on((call) => {
      if (call.url !== '/api/start') return undefined
      made.record.asked = [{ path: AROUND, trust: 'unasked' }]
      return problem(409, 'folder_restricted', {
        path: AROUND,
        trust: 'unasked',
      })
    })

    // First refusal.
    await act(async () => {
      await made.sdkFetch()('/api/start', { method: 'POST' })
    })
    await waitFor(() => container.querySelector('[role="group"]'))
    // Hide without answering.
    await click(buttonNamed(container, 'Hide')!)
    expect(container.querySelector('[role="group"]')).toBeNull()

    // Second refusal for the exact same path while first is still active.
    await act(async () => {
      await made.sdkFetch()('/api/start', { method: 'POST' })
    })
    await waitFor(() => container.querySelector('[role="group"]'))
    // Wait a tick for the re-announcement timer.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10))
    })
    const expected = `Not started. Answer for ${AROUND} to turn this on.`
    expect(transitions).toEqual([expected, '', expected])
    watcher.disconnect()
  })

  test('cancels a pending same-path re-announcement timer when its workspace unmounts', async () => {
    const first = host({ trust: 'trusted' }, 'w1')
    const second = host({ path: '/home/ada/other', trust: 'trusted' }, 'w2')
    const pair = (showFirst: boolean) => (
      <>
        {showFirst && (
          <FolderTrustNotice key="w1" trust={first.trust} surface="terminal" />
        )}
        <FolderTrustNotice key="w2" trust={second.trust} surface="workspace" />
      </>
    )
    const { container, rerender } = await render(pair(true))
    await waitFor(
      () => container.querySelectorAll('[data-folder-trust]').length === 2,
    )
    first.on((call) => {
      if (call.url !== '/api/start') return undefined
      first.record.asked = [{ path: AROUND, trust: 'unasked' }]
      return problem(409, 'folder_restricted', {
        path: AROUND,
        trust: 'unasked',
      })
    })
    await act(async () => {
      await first.sdkFetch()('/api/start', { method: 'POST' })
    })
    await waitFor(
      () =>
        document.querySelector('[data-folder-trust-announcer]')?.textContent ===
        `Not started. Answer for ${AROUND} to turn this on.`,
    )

    // Hold delay-0 timers so the second refusal's timer stays genuinely pending across unmount.
    const realSetTimeout = globalThis.setTimeout
    const realClearTimeout = globalThis.clearTimeout
    let nextId = 900_000
    const pending = new Map<number, () => void>()
    const cleared: number[] = []
    globalThis.setTimeout = ((
      fn: (...args: unknown[]) => void,
      ms?: number,
      ...args: unknown[]
    ) => {
      if (ms === 0) {
        const id = ++nextId
        pending.set(id, () => fn(...args))
        return id as unknown as ReturnType<typeof setTimeout>
      }
      return realSetTimeout(fn, ms, ...args)
    }) as typeof setTimeout
    globalThis.clearTimeout = ((id: ReturnType<typeof setTimeout>) => {
      const numeric = id as unknown as number
      if (pending.has(numeric)) {
        pending.delete(numeric)
        cleared.push(numeric)
        return
      }
      realClearTimeout(id)
    }) as typeof clearTimeout

    try {
      await act(async () => {
        await first.sdkFetch()('/api/start', { method: 'POST' })
      })
      // The timer must still be pending and the region cleared right now.
      expect(pending.size).toBe(1)
      expect(
        document.querySelector('[data-folder-trust-announcer]')!.textContent,
      ).toBe('')

      // Unmount while the timer is genuinely pending.
      await rerender(pair(false))
      expect(cleared).toHaveLength(1)
      expect(pending.size).toBe(0)

      // Flush any timer that was NOT cancelled (catches removing both cancel + callback guard).
      for (const callback of [...pending.values()]) callback()
      expect(
        document.querySelector('[data-folder-trust-announcer]')!.textContent,
      ).toBe('')
    } finally {
      globalThis.setTimeout = realSetTimeout
      globalThis.clearTimeout = realClearTimeout
    }
  })

  test('keeps a panel refusal open across a transient failed refresh of the same folder', async () => {
    const made = host({ trust: 'trusted' })
    const { container } = await show(made, 'terminal')
    made.on((call) => {
      if (call.url === '/api/start') {
        made.record.asked = [{ path: AROUND, trust: 'unasked' }]
        return problem(409, 'folder_restricted', {
          path: AROUND,
          trust: 'unasked',
        })
      }
      if (call.url.endsWith('/checkout/trust'))
        return problem(503, 'folder_trust_unavailable')
      return undefined
    })

    await act(async () => {
      await made.sdkFetch()('/api/start', { method: 'POST' })
    })
    await waitFor(() =>
      words(container).includes(
        'could not check whether this folder is trusted.',
      ),
    )

    // Recover the same folder via Try again: the panel refusal group must stay open.
    made.on(() => undefined)
    await click(buttonNamed(container, 'Try again')!)
    await waitFor(() =>
      container.querySelector('[data-folder-trust="trusted"]'),
    )
    expect(container.querySelector('[role="group"]')).not.toBeNull()
    expect(paths(container)).toContain(AROUND)
  })

  test('switching the workspace to a different folder resets hide, errors, saved text, and prior refusals', async () => {
    const made = host({ path: '/work/folder-a', trust: 'unasked' })
    const { container } = await show(made)
    // Trigger an error and hide the strip on folder A.
    made.on((call) =>
      call.method === 'POST' ? problem(409, 'folder_changed') : undefined,
    )
    await click(buttonNamed(container, 'Trust this folder')!)
    await waitFor(() => words(container).includes(PROBLEMS.changed))
    await click(buttonNamed(container, 'Hide')!)
    expect(container.querySelector('[role="group"]')).toBeNull()

    // Also trigger a refusal on folder A.
    made.on((call) => {
      if (call.url !== '/api/start') return undefined
      made.record.asked = [{ path: '/work/folder-a/sub', trust: 'unasked' }]
      return problem(409, 'folder_restricted', {
        path: '/work/folder-a/sub',
        trust: 'unasked',
      })
    })
    await act(async () => {
      await made.sdkFetch()('/api/start', { method: 'POST' })
    })
    await waitFor(() => container.querySelector('[role="group"]'))
    await click(buttonNamed(container, 'Hide')!)

    // Rebind the same workspace to folder B and refresh.
    made.on(() => undefined)
    made.record.path = '/work/folder-b'
    made.record.trust = 'unasked'
    made.record.asked = []
    await act(async () => {
      await made.trust.refresh()
    })
    await waitFor(() => paths(container)[0] === '/work/folder-b')
    expect(container.querySelector('[role="group"]')).not.toBeNull()
    expect(words(container)).not.toContain(PROBLEMS.changed)
    expect(container.querySelector('p[role="status"]')!.textContent).toBe('')
    expect(
      document.querySelector('[data-folder-trust-announcer]')!.textContent,
    ).toBe('')
  })

  test('overlapping answers while capabilities are slow never overwrite a second answer error or collapse the panel (R3-2d)', async () => {
    const made = host({
      trust: 'unasked',
      asked: [{ path: AROUND, trust: 'unasked' }],
    })
    const pendingCaps: ((value: unknown) => void)[] = []
    const { container } = await show(made, 'editor')
    await click(buttonNamed(container, 'Review trust')!)

    made.host.on(
      'capabilities',
      () =>
        new Promise((resolve) => {
          pendingCaps.push(resolve)
        }),
    )

    // Answer #1: trust DEMO succeeds immediately even though capabilities stay pending.
    const demoRow = container.querySelector(`[data-folder-path="${DEMO}"]`)!
    await click(buttonNamed(demoRow, 'Trust this folder')!)
    await waitFor(() =>
      (container.querySelector('p[role="status"]')?.textContent ?? '').includes(
        `Saved. ${DEMO} is trusted.`,
      ),
    )

    // Answer #2: restricting DEMO (or trusting AROUND) fails with 500 storage error.
    made.on((call) =>
      call.method === 'POST'
        ? problem(500, 'folder_trust_unavailable')
        : undefined,
    )
    await click(buttonNamed(demoRow, 'Restrict this folder')!)
    await waitFor(() => words(container).includes(PROBLEMS.storage))
    expect(container.querySelector('[role="group"]')).not.toBeNull()

    // Now Answer #1's slow capabilities read resolves: Answer #2's error and open panel must stay intact.
    for (const resolve of pendingCaps) {
      resolve({
        schema: 'theorem-workspace-capabilities/1',
        workspace_id: 'w1',
        version: '1.2.4',
        epoch: 'e2',
        cursor: '1',
        granted_by: 'test-host',
        operations: [],
      })
    }
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 15))
    })
    expect(container.querySelector('[role="group"]')).not.toBeNull()
    expect(words(container)).toContain(PROBLEMS.storage)
    expect(container.querySelector('p[role="status"]')!.textContent).toBe(
      PROBLEMS.storage,
    )
  })

  test('two-folder answers while capabilities never reply announce Saved at once and keep a second folder error (R3-2d)', async () => {
    const made = host({
      trust: 'unasked',
      asked: [{ path: AROUND, trust: 'unasked' }],
    })
    const { container } = await show(made, 'workspace')
    made.host.on('capabilities', () => new Promise(() => undefined))

    // Answer #1: trust DEMO -> "Saved." announced immediately and buttons remain free.
    const demoRow = container.querySelector(`[data-folder-path="${DEMO}"]`)!
    await click(buttonNamed(demoRow, 'Trust this folder')!)
    await waitFor(() =>
      (container.querySelector('p[role="status"]')?.textContent ?? '').includes(
        `Saved. ${DEMO} is trusted.`,
      ),
    )

    // Answer #2 on AROUND works immediately and shows its error if it fails.
    made.on((call) =>
      call.method === 'POST'
        ? problem(500, 'folder_trust_unavailable')
        : undefined,
    )
    const aroundRow = container.querySelector(`[data-folder-path="${AROUND}"]`)!
    await click(buttonNamed(aroundRow, 'Trust this folder')!)
    await waitFor(() => words(container).includes(PROBLEMS.storage))
    expect(container.querySelector('p[role="status"]')!.textContent).toBe(
      PROBLEMS.storage,
    )
  })

  test('keeps a panel refusal open and announced when a refusal arrives for a newly switched folder (R3-4d2, R3-4d3)', async () => {
    // R3-4d2: ready(/work/a) -> failed -> refusal(/work/b) -> ready(/work/b) on terminal panel
    const made = host({ path: '/work/a', trust: 'trusted' })
    const { container } = await show(made, 'terminal')
    made.on((call) =>
      call.url.endsWith('/checkout/trust')
        ? problem(503, 'folder_trust_unavailable')
        : undefined,
    )
    await act(async () => {
      await made.trust.refresh()
    })
    await waitFor(() =>
      words(container).includes(
        'could not check whether this folder is trusted.',
      ),
    )

    made.record.path = '/work/b'
    made.record.trust = 'unasked'
    made.record.asked = []
    made.on((call) =>
      call.url === '/api/start'
        ? problem(409, 'folder_restricted', {
            path: '/work/b',
            trust: 'unasked',
          })
        : undefined,
    )
    await act(async () => {
      await made.sdkFetch()('/api/start', { method: 'POST' })
    })
    await waitFor(() => paths(container)[0] === '/work/b')
    expect(container.querySelector('[role="group"]')).not.toBeNull()
    expect(
      document.querySelector('[data-folder-trust-announcer]')!.textContent,
    ).toBe('Not started. Answer for /work/b to turn this on.')

    // R3-4d3: stale ready(/work/b) -> refusal(/work/c) -> ready(/work/c)
    await click(buttonNamed(container, 'Hide')!)
    expect(container.querySelector('[role="group"]')).toBeNull()
    made.record.path = '/work/c'
    made.record.trust = 'unasked'
    made.on((call) =>
      call.url === '/api/start'
        ? problem(409, 'folder_restricted', {
            path: '/work/c',
            trust: 'unasked',
          })
        : undefined,
    )
    await act(async () => {
      await made.sdkFetch()('/api/start', { method: 'POST' })
    })
    await waitFor(() => paths(container)[0] === '/work/c')
    expect(container.querySelector('[role="group"]')).not.toBeNull()
    expect(
      document.querySelector('[data-folder-trust-announcer]')!.textContent,
    ).toBe('Not started. Answer for /work/c to turn this on.')
  })

  test('another workspace never shows what the last one was answering', async () => {
    const first = host()
    const second = host({ path: '/home/ada/other' }, 'w2')
    const view = await show(first)
    const wait = held()
    first.on((call) => (call.method === 'POST' ? wait.response : undefined))
    await click(buttonNamed(view.container, 'Trust this folder')!)
    await view.rerender(
      <FolderTrustNotice trust={second.trust} surface="workspace" />,
    )
    await waitFor(() => paths(view.container)[0] === '/home/ada/other')
    await act(async () => wait.release(problem(409, 'folder_changed')))
    await waitFor(() => first.trust.snapshot().saving === undefined)
    expect(paths(view.container)).toEqual(['/home/ada/other'])
    expect(words(view.container)).not.toContain(PROBLEMS.changed)
    expect(words(view.container)).not.toContain('Saving')
    expect(words(view.container)).toContain('Do you trust this folder?')
    expect(second.posts()).toEqual([])
  })
})
