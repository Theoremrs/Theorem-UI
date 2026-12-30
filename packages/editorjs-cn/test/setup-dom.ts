import { GlobalRegistrator } from '@happy-dom/global-registrator'

// Editor.js is a browser library: component tests mount a real instance in a
// real (happy-dom) DOM, so events, selection and MutationObserver behave.
GlobalRegistrator.register()

const global = globalThis as unknown as {
  requestIdleCallback?: (
    callback: (deadline: {
      didTimeout: boolean
      timeRemaining: () => number
    }) => void,
  ) => number
  cancelIdleCallback?: (handle: number) => void
}

if (global.requestIdleCallback === undefined) {
  global.requestIdleCallback = (callback) =>
    setTimeout(
      () => callback({ didTimeout: false, timeRemaining: () => 50 }),
      0,
    ) as unknown as number
}
if (global.cancelIdleCallback === undefined) {
  global.cancelIdleCallback = (handle) => clearTimeout(handle)
}

// happy-dom has no queryCommandState. Editor.js asks it for each inline tool's
// state when the inline toolbar opens, in a promise nobody awaits, so a test
// that selects text ended the run with an unhandled TypeError (exit 1) after
// every test had passed. No format is active in a fresh document.
const commands = document as unknown as {
  queryCommandState?: (command: string) => boolean
}
commands.queryCommandState ??= () => false

// React's act() environment flag for component tests.
;(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true
