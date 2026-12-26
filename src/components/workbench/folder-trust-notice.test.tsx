// SOURCING: none — bun:test over ./folder-trust-notice with the real folder-trust owner and environment, over ../../lib/workbench/trust/test-trust-host.
import { afterEach, describe, expect, test } from 'bun:test'
import { act } from 'react'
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
  test('an older host shows nothing', async () => {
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
  })

  test('a repository inside the folder does not say everything is off', async () => {
    const made = host({
      trust: 'trusted',
      asked: [{ path: `${DEMO}/vendor/lib`, trust: 'unasked' }],
    })
    const { container } = await show(made, 'terminal')
    expect(words(container)).toContain('Another folder needs your answer.')
    expect(words(container)).toContain(
      'What would run from there stays off until it is trusted.',
    )
    expect(words(container)).not.toContain('source control are off')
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
    // Only something known to run there lets the rest of the folder read as unaffected,
    // and what the folder depends on holds all of it back.
    const needed = [
      'main_repository',
      'git_directory',
      'submodule_parent',
      'enclosing_repository',
    ].includes(reason ?? '')
    expect(words(container)).toContain(
      needed
        ? 'Language help, run, tests, debug and source control are off.'
        : reason === 'starts_here'
          ? 'What would run from there stays off'
          : 'Some things may stay off until it is trusted.',
    )
    expect(words(container).includes('Nothing starts until')).toBe(needed)
  })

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
    expect(document.querySelector('[data-folder-trust-announcer]')).toBeNull()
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
