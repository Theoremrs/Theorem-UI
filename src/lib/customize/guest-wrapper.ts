// SOURCING: the platform's Content-Security-Policy `frame-src`, which the
// browser checks on every navigation of a child frame, including one the child
// starts itself. A guest's own policy cannot stop it navigating its own window,
// so the guest runs in a srcdoc child of a host-written document that may frame
// nothing: a navigation is refused before a request is made.
// The outer document relays the block handshake (sandbox/connect.ts) and
// nothing else.
import { CONNECT_MESSAGE, READY_MESSAGE } from '@/lib/blocks/sandbox/protocol'

const POLICY = 'meta[http-equiv="Content-Security-Policy"]'

const RELAY = `
const guest = document.querySelector('iframe')
let loads = 0
addEventListener('message', (event) => {
  const type = event.data && event.data.type
  if (event.source === guest.contentWindow && type === ${JSON.stringify(READY_MESSAGE)})
    parent.postMessage({ type }, '*')
  else if (event.source === parent && type === ${JSON.stringify(CONNECT_MESSAGE)})
    guest.contentWindow.postMessage({ type }, '*', [...event.ports])
})
// A second load means the guest left its document. Asking to connect again is
// what makes the host drop the connection, as it does for any navigated frame.
guest.addEventListener('load', () => {
  if (++loads > 1) parent.postMessage({ type: ${JSON.stringify(READY_MESSAGE)} }, '*')
})
`

/** The document the host frames in place of the guest's own page. */
export function wrapGuestDocument(page: string): string {
  const guestPolicy = new DOMParser()
    .parseFromString(page, 'text/html')
    .querySelector(POLICY)
    ?.getAttribute('content')
  // The srcdoc child inherits this document's policy, so it has to allow
  // exactly what the guest's own policy allows.
  if (!guestPolicy)
    throw new Error('A customized view needs a content policy to be framed.')

  const outer = document.implementation.createHTMLDocument('')
  const charset = outer.createElement('meta')
  charset.setAttribute('charset', 'utf-8')
  const policy = outer.createElement('meta')
  policy.httpEquiv = 'Content-Security-Policy'
  policy.content = `${guestPolicy}; frame-src 'none'`
  const style = outer.createElement('style')
  style.textContent =
    'html,body{margin:0;height:100%}iframe{display:block;width:100%;height:100%;border:0}'
  outer.head.replaceChildren(charset, policy, style)
  const frame = outer.createElement('iframe')
  frame.setAttribute('sandbox', 'allow-scripts')
  const relay = outer.createElement('script')
  relay.textContent = RELAY
  frame.setAttribute('srcdoc', page)
  outer.body.append(frame, relay)
  return `<!doctype html>\n${outer.documentElement.outerHTML}`
}
