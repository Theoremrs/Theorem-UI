// The page side of scripts/e2e/app-check-isolation.mjs: `app.check` answered as
// the app answers the agent's, and the same page opened as a saved revision is
// (app-revision-frame.tsx), with the app's own frame, bridge and hosts.
import { answerAppRequest } from '@/lib/blocks/app-operations'
import { pinnedAppHost, pinnedAppState } from '@/lib/blocks/document-app'
import { FrameConnection, openFrame } from '@/lib/blocks/executor'
import { hostedAppDocument } from '@/lib/blocks/hosted-app'

const check = (html: string) =>
  answerAppRequest({
    runId: 'run',
    requestRef: crypto.randomUUID(),
    operation: 'app.check',
    args: { html, runMs: 5000 },
    expectedRevision: 0,
  })

/** Opens the App where the person would see it; answers what it shows. */
async function openApp(html: string): Promise<string> {
  const state = pinnedAppState(null)
  await state.ready
  const frame = document.createElement('iframe')
  openFrame(frame)
  let shown = ''
  const said = new Promise<string>((resolve) => {
    const connection = new FrameConnection(frame, {
      ...pinnedAppHost(html, 'app-document', state.state),
      onSnapshot: (copy) => {
        shown =
          new DOMParser()
            .parseFromString(copy, 'text/html')
            .getElementById('out')?.textContent ?? ''
        if (shown.startsWith('done ')) resolve(shown)
      },
    })
    void connection.connected.catch(() => resolve('never connected'))
  })
  frame.src = URL.createObjectURL(
    new Blob([await hostedAppDocument(html)], { type: 'text/html' }),
  )
  document.getElementById('view')!.append(frame)
  return Promise.race([
    said,
    new Promise<string>((resolve) => setTimeout(() => resolve(shown), 15_000)),
  ])
}

// What each frame this page makes was allowed, as it was made.
const madeFrames: Array<{
  sandbox: string | null
  allow: string | null
  inert: boolean
}> = []
new MutationObserver((changes) => {
  for (const node of changes.flatMap((change) => [...change.addedNodes]))
    if (node instanceof HTMLIFrameElement)
      madeFrames.push({
        sandbox: node.getAttribute('sandbox'),
        allow: node.getAttribute('allow'),
        inert: node.inert,
      })
}).observe(document.body, { childList: true })

Object.assign(window, { check, openApp, madeFrames })
