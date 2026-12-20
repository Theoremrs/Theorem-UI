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

// React's act() environment flag for component tests.
;(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true
