// Gives bun test a browser DOM, which the editors need.
import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { MotionGlobalConfig } from 'framer-motion'

// Keep Bun's own Fetch API and the streams its bodies use. happy-dom's Request
// and Headers drop the headers a browser may not set (Host, Cookie, Origin,
// Set-Cookie), and the desktop server's tests send and read exactly those.
// Bun's Request also only understands Bun's own signals and body types.
const bunFetchApi = {
  fetch,
  Request,
  Response,
  Headers,
  AbortController,
  AbortSignal,
  Blob,
  File,
  FormData,
  TransformStream,
  WritableStream,
}

// One platform on every machine. happy-dom builds its user agent from the host
// (`X11; Darwin arm64` here, `X11; Linux x86_64` in CI), and platform-adaptive
// code such as @tanstack/hotkeys reads "win" in "Darwin" and takes the Windows
// path, so a run here could pass what CI fails. Linux is what CI runs.
GlobalRegistrator.register({
  settings: {
    navigator: {
      userAgent:
        'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HappyDOM',
    },
  },
})
// happy-dom has no queryCommandState. Editor.js asks it for each inline tool's
// state when the inline toolbar opens, in a promise nobody awaits, so a test
// that selects text could end the run with an unhandled TypeError (exit 1)
// after every test had passed. No format is active in a fresh document.
const commands = document as unknown as {
  queryCommandState?: (command: string) => boolean
}
commands.queryCommandState ??= () => false

// happy-dom answers getModifierState('AltGraph') with altKey, so every Ctrl+Alt
// chord reads as AltGr and no Mod+Alt shortcut matches on Linux. A browser
// reports AltGraph only while AltGr itself is held, which no test event models.
const modifierState = KeyboardEvent.prototype.getModifierState
KeyboardEvent.prototype.getModifierState = function (key: string) {
  return String(key).toLowerCase() === 'altgraph'
    ? false
    : modifierState.call(this, key)
}
// happy-dom has no document.compatMode, and KaTeX refuses to
// render unless it reads standards mode.
Object.defineProperty(document, 'compatMode', { value: 'CSS1Compat' })
// framer-motion's switch for tests: each animation jumps to its end. happy-dom
// rejects a cancelled animation's `finished` without marking it handled, as
// browsers do, so one cut short would fail whichever test was running.
MotionGlobalConfig.skipAnimations = true

// A browser that navigates fires `pagehide` on the page it leaves and never
// reuses that page's module state. happy-dom's setURL only moves the location,
// and every test file runs in one process, so state a page keeps until it is
// left (the Theorem client's session, for one) outlived the file that set the
// page up and reached the next. Fire `pagehide` when setURL leaves the
// document, as a navigation does; a change of fragment alone does not.
const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
const setURL = page.setURL.bind(page)
page.setURL = (url: string) => {
  const from = new URL(window.location.href)
  const to = new URL(url, from)
  from.hash = ''
  to.hash = ''
  if (from.href !== to.href) window.dispatchEvent(new Event('pagehide'))
  setURL(url)
}

for (const [name, value] of Object.entries(bunFetchApi)) {
  Object.defineProperty(globalThis, name, {
    value,
    configurable: true,
    writable: true,
  })
}
