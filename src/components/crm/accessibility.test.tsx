import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'
import { act } from 'react'
import { useState } from 'react'
import { useRouterState } from '@tanstack/react-router'
import { mountWithRouter } from './memory-test-kit'
import { useMemoryNavigate } from './navigation'
import { memoryPanel } from './memory-panel'
import { useIndexNavigate } from '@/components/index/navigation'
import {
  buttonNamed,
  cleanup,
  click,
  render,
  waitFor,
} from '../../../test/blocks/render'
import { StartingChoices } from '@/components/sources/starting-choices'
import { OnboardingCard, STEPS } from '@/components/sources/onboarding-card'
import type { StartingPreset } from '@/lib/theorem/memory'
import { releaseAll } from './held-state'
import { SidePanel } from './side-panel'

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM

beforeAll(() => page.setURL('http://localhost:3000/'))
afterAll(() => page.setURL('about:blank'))
afterEach(async () => {
  await cleanup()
  releaseAll()
})

const settled = () =>
  act(() => new Promise<void>((resolve) => setTimeout(resolve, 30)))

function Opener({ replaced }: { replaced?: boolean }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      {/* A record preview is replaced by the panel it opens. */}
      {(!open || !replaced) && (
        <button
          type="button"
          aria-label="Why Due"
          onClick={() => setOpen(true)}
        >
          Why
        </button>
      )}
      {open && (
        <SidePanel
          kind="Due"
          label="Belief: Due"
          onClose={() => setOpen(false)}
        >
          <p>Friday</p>
        </SidePanel>
      )}
    </>
  )
}

test.each([false, true])(
  'D1: a panel takes the focus and gives it back to where it came from (opener replaced: %s)',
  async (replaced) => {
    const { container } = await render(<Opener replaced={replaced} />)
    const why = () =>
      container.querySelector<HTMLElement>('[aria-label="Why Due"]')!
    why().focus()
    await click(why())
    await settled()
    expect(document.activeElement!.getAttribute('aria-label')).toBe(
      'Close preview',
    )
    await act(async () => {
      document.activeElement!.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
      )
    })
    await settled()
    expect(document.activeElement).toBe(why())
  },
)

test('D1: a panel shown a moment after it is mounted still takes the focus', async () => {
  const focus = HTMLElement.prototype.focus
  let hidden = true
  // What a browser does with a control the dock has not shown yet.
  HTMLElement.prototype.focus = function (options) {
    if (!(hidden && this.closest('aside'))) focus.call(this, options)
  }
  try {
    const { container } = await render(<Opener />)
    container.querySelector<HTMLElement>('[aria-label="Why Due"]')!.focus()
    await click(container.querySelector<HTMLElement>('[aria-label="Why Due"]')!)
    hidden = false
    await waitFor(
      () =>
        document.activeElement!.getAttribute('aria-label') === 'Close preview',
    )
  } finally {
    HTMLElement.prototype.focus = focus
  }
})

function Choosing() {
  const [preset, setPreset] = useState<StartingPreset>('coding_history')
  return <StartingChoices selected={preset} onSelect={setPreset} />
}

test('D2: the first choice is one tab stop, and the arrows move the selection', async () => {
  const { container } = await render(<Choosing />)
  const radios = () => [
    ...container.querySelectorAll<HTMLElement>('[role="radio"]'),
  ]
  expect(radios().filter((radio) => radio.tabIndex === 0)).toHaveLength(1)
  radios()[0]!.focus()
  await act(async () => {
    radios()[0]!.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }),
    )
  })
  await waitFor(() => radios()[1]!.getAttribute('aria-checked') === 'true')
  expect(document.activeElement).toBe(radios()[1]!)
})

function Steps() {
  const [step, setStep] = useState(0)
  const next = (
    <button type="button" onClick={() => setStep(1)}>
      Next
    </button>
  )
  return step === 0 ? (
    <OnboardingCard key="bring" {...STEPS.bring} help="One" actions={next}>
      a
    </OnboardingCard>
  ) : (
    <OnboardingCard key="place" {...STEPS.place} help="Two">
      b
    </OnboardingCard>
  )
}

test('D2: a new step takes the focus its predecessor’s Next had', async () => {
  const { container } = await render(<Steps />)
  const next = buttonNamed(container, 'Next')!
  next.focus()
  await click(next)
  await settled()
  expect(document.activeElement!.textContent).toBe(STEPS.place.title)
})

function FromPreview() {
  const { item } = useRouterState({
    select: (state) => state.location.search as { item?: string },
  })
  const url = useIndexNavigate()
  const memory = useMemoryNavigate()
  const href = useRouterState({ select: (state) => state.location.href })
  return (
    <>
      <button type="button" onClick={() => memory.openBelief('issue:x')}>
        Why
      </button>
      {item && memoryPanel(item, url.closeItem, url.openItem)}
      <output>{href}</output>
    </>
  )
}

test('D1: closing a belief opened from a record preview goes back to the preview', async () => {
  const { container } = await mountWithRouter(
    () => <FromPreview />,
    '/index?item=record:Commitment/commitment:materials',
  )
  const at = () =>
    decodeURIComponent(container.querySelector('output')!.textContent)
  await click(buttonNamed(container, 'Why')!)
  await waitFor(() => at().includes('belief:issue:x'))
  await click(
    container.querySelector<HTMLElement>('[aria-label="Close preview"]')!,
  )
  await waitFor(() => at().includes('record:Commitment/commitment:materials'))
})

/** A table that redraws its rows while the panel is over it, as a fold does. */
function Redrawn() {
  const [open, setOpen] = useState(false)
  const [drawn, setDrawn] = useState(0)
  return (
    <>
      <header data-crm-region="page-header">
        <h1>Review</h1>
      </header>
      {drawn < 2 && (
        <table key={drawn}>
          <tbody>
            <tr data-focus-key="row:issue:a">
              <td>
                <button type="button" onClick={() => setOpen(true)}>
                  Do you prefer C++?
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      )}
      {open && (
        <SidePanel
          item="belief:issue:a"
          kind="Belief"
          label="Belief: C++"
          onClose={() => setOpen(false)}
        >
          <button type="button" onClick={() => setDrawn((n) => n + 1)}>
            Redraw
          </button>
        </SidePanel>
      )}
    </>
  )
}

test.each([
  [1, 'Do you prefer C++?'],
  [2, 'Review'],
])(
  'D1: closing finds the row again by its id, else the heading (redrawn %i)',
  async (times, lands) => {
    const { container } = await render(<Redrawn />)
    const row = buttonNamed(container, 'Do you prefer C++?')!
    row.focus()
    await click(row)
    await settled()
    for (let n = 0; n < times; n++)
      await click(buttonNamed(container, 'Redraw')!)
    await click(
      container.querySelector<HTMLElement>('[aria-label="Close preview"]')!,
    )
    await settled()
    expect(document.activeElement!.textContent).toBe(lands)
  },
)

function Retried() {
  const [failed, setFailed] = useState(true)
  return (
    <SidePanel
      item="belief:x"
      kind="Due"
      label="Belief: Due"
      onClose={() => {}}
    >
      <h2>Friday</h2>
      {failed && (
        <button type="button" data-retry onClick={() => setFailed(false)}>
          Try again
        </button>
      )}
    </SidePanel>
  )
}

test('D1: when a retry button goes, the heading takes the focus', async () => {
  const { container } = await render(<Retried />)
  const retry = buttonNamed(container, 'Try again')!
  retry.focus()
  await click(retry)
  await settled()
  expect(document.activeElement!.textContent).toBe('Friday')
})

test('D1: a panel drawn again keeps what first opened it, not the close button before it', async () => {
  function Reopened() {
    const [shown, setShown] = useState<'none' | 'preview' | 'belief'>('none')
    return (
      <>
        <button
          type="button"
          aria-label="Noor"
          onClick={() => setShown('preview')}
        >
          Noor
        </button>
        {shown === 'preview' && (
          <SidePanel
            item="record:noor"
            kind="Person"
            label="Noor"
            onClose={() => setShown('none')}
          >
            <button type="button" onClick={() => setShown('belief')}>
              Why
            </button>
          </SidePanel>
        )}
        {shown === 'belief' && (
          <SidePanel
            item="belief:noor"
            kind="Role"
            label="Role"
            onClose={() => setShown('preview')}
          >
            <p>Glaze</p>
          </SidePanel>
        )}
      </>
    )
  }
  const { container } = await render(<Reopened />)
  const close = () =>
    click(container.querySelector<HTMLElement>('[aria-label="Close preview"]')!)
  const noor = () =>
    container.querySelector<HTMLElement>('[aria-label="Noor"]')!
  noor().focus()
  await click(noor())
  await settled()
  buttonNamed(container, 'Why')!.focus()
  await click(buttonNamed(container, 'Why')!)
  await settled()
  await close()
  await settled()
  await close()
  await settled()
  expect(document.activeElement).toBe(noor())
})

function Resizing() {
  const [open, setOpen] = useState(false)
  const [width, setWidth] = useState('wide')
  return (
    <>
      <button type="button" aria-label="Row Noor" onClick={() => setOpen(true)}>
        Noor
      </button>
      <button type="button" data-resize="" onClick={() => setWidth('narrow')}>
        Narrow
      </button>
      {open && (
        <SidePanel key={width} item="record:noor" kind="Person" label="Noor" onClose={() => setOpen(false)}>
          <button type="button" aria-label="Edit role">Edit</button>
        </SidePanel>
      )}
    </>
  )
}

test('D1: a panel drawn again for another width still gives the focus to what first opened it', async () => {
  const { container } = await render(<Resizing />)
  const find = (label: string) => container.querySelector<HTMLElement>(`[aria-label="${label}"]`)!
  find('Row Noor').focus()
  await click(find('Row Noor'))
  await settled()
  find('Edit role').focus()
  await click(container.querySelector<HTMLElement>('[data-resize]')!)
  await settled()
  await click(find('Close preview'))
  await waitFor(() => document.activeElement === find('Row Noor'))
})
