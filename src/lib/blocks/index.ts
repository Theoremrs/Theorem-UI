// SOURCING: React.lazy and Suspense (each view's code, with the compiler and
// runtime behind it, loads the first time a file needs it), as Phase 3's
// builtins.ts loads its handlers' views, registered through Phase 3's handler
// registry. What live blocks add to the file handlers (plan D13) and to the
// code editor.
import { Suspense, createElement, lazy } from 'react'
import type { ComponentType } from 'react'
import { BlockMessage } from '@/components/blocks/block-status'
import { lastRunMargin } from '@/components/blocks/last-run-margin'
import {
  registerCodeExtension,
  registerHandler,
} from '@/lib/handlers/registry'
import type { CodeExtension } from '@/lib/handlers/registry'
import type { FileHandler, HandlerMatchInput } from '@/lib/handlers/types'
import { runsAsTool } from './tools'

/** A view whose code loads when it is first shown. */
function lazyView<TProps extends object>(
  load: () => Promise<ComponentType<TProps>>,
): ComponentType<TProps> {
  const View = lazy(async () => ({ default: await load() }))
  return function LazyView(props: TProps) {
    return createElement(
      Suspense,
      { fallback: createElement(BlockMessage, null, 'Loading…') },
      createElement(View, props),
    )
  }
}

const tool = () => import('@/components/blocks/tool-handler')
const htmlApp = () => import('@/components/blocks/html-app-handler')

const isFile = ({ entry }: HandlerMatchInput) => entry.kind === 'file'

const TOOL_TEMPLATE = `// uses:
// A tool shows what its default export renders. It may fetch from anywhere;
// name what it reads or writes in the folder on the line above, such as
// files.read("Data/habits.csv") or state("habits").

export default function Tool() {
  return <p>A new tool.</p>
}
`

const HTML_TEMPLATE = `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <!--
      What the app reads or writes in the folder, such as
      files.read("Data/habits.csv") or state("habits"). The app reaches them
      through window.theorem once window.theorem.ready resolves; it may fetch
      from anywhere itself.
    -->
    <meta name="theorem:uses" content="" />
    <title>App</title>
  </head>
  <body>
    <p>A new app.</p>
  </body>
</html>
`

export const blockHandlers: Array<FileHandler> = [
  {
    id: 'tool',
    label: 'Tool',
    priority: 60,
    match: (input) => input.extension === 'tsx' && isFile(input),
    Panel: lazyView(() => tool().then((m) => m.ToolPanel)),
    Card: lazyView(() => tool().then((m) => m.ToolCard)),
    create: { label: 'Tool', extension: 'tsx', initial: () => TOOL_TEMPLATE },
  },
  {
    id: 'html-app',
    label: 'HTML app',
    priority: 60,
    match: (input) =>
      (input.extension === 'html' || input.extension === 'htm') &&
      isFile(input),
    Panel: lazyView(() => htmlApp().then((m) => m.HtmlAppPanel)),
    Card: lazyView(() => htmlApp().then((m) => m.HtmlAppCard)),
    create: {
      label: 'HTML app',
      extension: 'html',
      initial: () => HTML_TEMPLATE,
    },
  },
  {
    id: 'html-folder',
    label: 'HTML app folder',
    priority: 10,
    match: ({ entry }) => entry.kind === 'directory',
    Panel: lazyView(() => htmlApp().then((m) => m.HtmlAppPanel)),
    Card: lazyView(() => htmlApp().then((m) => m.HtmlAppCard)),
  },
]

const RunToolbar = lazy(() => tool().then((m) => ({ default: m.RunToolbar })))

/**
 * The code editor's Run control, and last-run values at the end of each line
 * of a TypeScript or JavaScript file. Other files load nothing.
 */
export const blockCodeExtension: CodeExtension = {
  id: 'blocks',
  extensions: (file) =>
    runsAsTool(file.path) ? [lastRunMargin(file.client.workspace.id)] : [],
  Toolbar: (file) =>
    runsAsTool(file.path)
      ? createElement(
          Suspense,
          { fallback: null },
          createElement(RunToolbar, file),
        )
      : null,
}

/**
 * Registers the live block handlers and code editor extensions beside the
 * built-in handlers. Registering again replaces them in place. Returns the undo.
 */
export function registerLiveBlocks(): () => void {
  const undo = [
    ...blockHandlers.map(registerHandler),
    registerCodeExtension(blockCodeExtension),
  ]
  return () => {
    for (const fn of undo) fn()
  }
}
