// SOURCING: the loader's hook (`useLoaded`) rendered the way a component uses
// it. A stale chunk after a deploy must not leave the chat without an input.
import { afterEach, expect, test } from 'bun:test'
import { loadOnceUntilFailure, useLoaded } from './composer-engine-loader'
import { cleanup, click, render, waitFor } from '../../../test/blocks/render'

afterEach(cleanup)

function Probe({ load }: { load: () => Promise<string> }) {
  const { loaded, retry } = useLoaded(load, undefined, () => undefined)
  return loaded.status === 'failed' ? (
    <button onClick={retry}>Try again</button>
  ) : (
    <p>{loaded.status === 'ready' ? loaded.value : 'loading'}</p>
  )
}

test('a failed load offers another try, and the try loads it', async () => {
  let calls = 0
  const load = loadOnceUntilFailure(() => {
    calls += 1
    return calls === 1
      ? Promise.reject(new Error('chunk gone after a deploy'))
      : Promise.resolve('engine')
  })
  const { container } = await render(<Probe load={load} />)
  const again = await waitFor(() => container.querySelector('button'))
  expect(again.textContent).toBe('Try again')
  await click(again)
  await waitFor(() => container.querySelector('p')?.textContent === 'engine')
  expect(calls).toBe(2)
})

test('what an earlier mount loaded is shown at once and not loaded again', async () => {
  let calls = 0
  function Held() {
    const { loaded } = useLoaded(
      () => {
        calls += 1
        return Promise.resolve('x')
      },
      'held',
      () => undefined,
    )
    return <p>{loaded.status === 'ready' ? loaded.value : 'loading'}</p>
  }
  const { container } = await render(<Held />)
  expect(container.querySelector('p')?.textContent).toBe('held')
  expect(calls).toBe(0)
})
