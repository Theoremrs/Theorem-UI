// SOURCING: react-markdown + remark-gfm + @tailwindcss/typography (documents), the Shiki code block (CodeFile, code), the installed beautiful-mermaid MermaidDiagram (diagrams), assistant-ui's flow-graph element (graphs), notebook-artifact (Observable and marimo notebooks in the hosted frame), OpenUI's Renderer over theorem-artifacts (openui/renderer)
//
// The renderers this build mounts. Which one shows an artifact at a distance
// is the registry's answer (artifact-registry: contributions + resolve); a
// representation with no mounted renderer gets the Theorem card, which says
// what the artifact is and shows its fallbackText.
import {
  Suspense,
  createElement,
  isValidElement,
  lazy,
  useContext,
  useEffect,
  useMemo,
} from 'react'
import type { FC, ReactElement, ReactNode } from 'react'
import Markdown from 'react-markdown'
import type { Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import {
  DependencyGraph,
  readGraph,
} from '@/components/assistant-ui/elements/dependency-graph'
import { MermaidDiagram } from '@/components/assistant-ui/elements/mermaid-diagram'
import { CodeFile } from '@/components/assistant-ui/elements/code-file'
import { fenceTitle } from '@/components/assistant-ui/elements/code-lines'
import { DocumentApp, DocumentAppView } from '@/components/blocks/document-app'
import { appDocumentFor } from '@/lib/theorem/apps'
import { cn } from '@/lib/utils'
import type { Distance } from '@/lib/artifacts/contributions'
import { useArtifactMessageId, useThreadArtifacts } from './artifact-model'
import type { TheoremArtifact } from './artifact-model'
import { AppPreview } from './app-revision-frame'
import { DocumentCard } from './document-card'
import { MixedArtifactPanel, MixedArtifactReply } from './mixed-artifact'
import { AppRevision } from './app-history'
import { NotebookArtifact, NotebookRuntime } from './notebook-artifact'
import { OpenUIArtifact } from './openui/renderer'
import { LiveMixedArtifact } from './live-mixed-artifact'
import {
  SceneFromElsewhere,
  SceneInConversation,
  SceneInReply,
} from '@/components/chat/scene-part'
import {
  mountRenderers,
  rendererFor,
  representationOf,
} from './artifact-registry'
import type { RendererProps } from './artifact-registry'
import { ArtifactElsewhere, useArtifactView } from './artifact-view'
import { surfaceOf, useArtifactRuntimes } from './artifact-runtime'
import type { RuntimeRecord } from './artifact-runtime'
import {
  HostedArtifact,
  mountRuntimes,
  runtimeElsewhere,
  useRuntimeHostPresent,
  versionName,
} from './artifact-runtime-host'
import type { RuntimePresentation } from './artifact-runtime-host'

/** A fenced block inside a document: the child of <pre> is <code class="language-x">. */
function fencedCode(
  children: ReactNode,
): { language: string; code: string } | undefined {
  if (!isValidElement(children)) return undefined
  const props = (
    children as ReactElement<{ className?: string; children?: ReactNode }>
  ).props
  const language =
    /language-([^\s]+)/.exec(props.className ?? '')?.[1] ?? 'text'
  const code = typeof props.children === 'string' ? props.children : undefined
  return code === undefined ? undefined : { language, code }
}

const documentComponents: Components = {
  pre({ children, node }) {
    const block = fencedCode(children)
    if (!block) return <pre>{children}</pre>
    if (block.language === 'mermaid')
      return (
        <div className="not-prose my-4">
          <MermaidDiagram code={block.code} className="rounded-lg" />
        </div>
      )
    // The intrinsic code child's React props omit its HAST node. Read the
    // fence metadata from the pre's code node, using chat's title contract.
    const codeNode = node?.children.find(
      (child) => child.type === 'element' && child.tagName === 'code',
    )
    const meta = codeNode?.type === 'element' ? codeNode.data?.meta : undefined
    return (
      <CodeFile
        className="my-4"
        language={block.language}
        code={block.code}
        title={fenceTitle(typeof meta === 'string' ? meta : undefined)}
      />
    )
  },
}

/** Markdown as Theorem documents read, in artifacts and the Index alike. */
export const MarkdownDocument: FC<{ content: string; className?: string }> = ({
  content,
  className,
}) => (
  <article
    className={cn(
      'prose prose-theorem max-w-none text-base leading-6',
      className,
    )}
  >
    <Markdown remarkPlugins={[remarkGfm]} components={documentComponents}>
      {content}
    </Markdown>
  </article>
)

const DocumentArtifact: FC<RendererProps> = ({ artifact }) => (
  <MarkdownDocument content={artifact.content} />
)

const CodeArtifact: FC<RendererProps> = ({ artifact }) => (
  <CodeFile
    className="my-0 w-full"
    language={artifact.language ?? 'text'}
    code={artifact.content}
  />
)

const DiagramArtifact: FC<RendererProps> = ({ artifact }) => (
  <MermaidDiagram code={artifact.content} className="rounded-lg bg-raised" />
)

/**
 * In the reply a diagram is the drawing alone, on the conversation's own
 * ground and in line with its text: no card, title or fill around it.
 */
const DiagramReply: FC<RendererProps> = ({ artifact }) => (
  <MermaidDiagram
    code={artifact.content}
    className="my-3 rounded-none bg-transparent p-0 [&_svg]:mx-0"
  />
)

/** A DAG the agent wrote as nodes, drawn as it is, with nothing around it. */
const GraphArtifact: FC<RendererProps> = ({ artifact }) => {
  const graph = useMemo(() => readGraph(artifact.content), [artifact.content])
  return graph ? (
    <DependencyGraph
      aria-label={artifact.title}
      graph={graph}
      className="my-3"
    />
  ) : (
    <TheoremCard artifact={artifact} reason="The graph could not be read" />
  )
}

/** A short opening of a long document, for the conversation. */
const CodeExcerpt: FC<RendererProps> = ({ artifact }) => (
  <div className="max-h-64 overflow-hidden [mask-image:linear-gradient(to_bottom,black_70%,transparent)]">
    <CodeArtifact artifact={artifact} latest />
  </div>
)

/**
 * The App's workspace body: the live App for its newest revision, the pinned
 * source for an older one. With the runtime host mounted, the newest
 * revision's view attaches to the App's one runtime (AR-08) wherever it is
 * drawn; a newest part still being written, which names no document yet,
 * keeps showing the runtime of the revision before it (AR-10). Without the
 * host, the App runs here as it always has.
 */
const AppArtifact: FC<RendererProps> = ({ artifact, latest }) => {
  const hosted = useRuntimeHostPresent()
  const elsewhere = useContext(ArtifactElsewhere)
  const running = useArtifactRuntimes(
    (s) =>
      Object.values(s.runtimes).find(
        (one) => one.primary && one.artifactId === artifact.artifactId,
      )?.documentId,
  )
  if (!latest) return <AppRevision artifact={artifact} />
  const documentId = artifact.documentId || (hosted ? running : undefined)
  if (hosted && documentId)
    return (
      <HostedArtifact
        artifact={artifact}
        documentId={documentId}
        renderer="theorem-app"
        conversation={elsewhere}
      />
    )
  return <InPlaceApp artifact={artifact} />
}

const InPlaceApp: FC<{ artifact: TheoremArtifact }> = ({ artifact }) =>
  artifact.documentId ? (
    <DocumentApp
      key={artifact.documentId}
      documentId={artifact.documentId}
      pinnedPosition={artifact.documentPosition}
      initiallyRunning
    />
  ) : (
    <p role="alert">This App couldn't be opened.</p>
  )

/**
 * An App's runtime as the host runs it: one DocumentAppView for as long as
 * the runtime lives, whichever view shows it. It tells the host each startup
 * and what runs, and it asks nothing of a conversation other than its own.
 */
const AppRuntime: FC<{
  runtime: RuntimeRecord
  /** Where the holder shows its frame (artifact-runtime-host, D1). */
  presentation?: RuntimePresentation
}> = ({ runtime, presentation }) => {
  const { id, documentId, conversation, pinnedPosition } = runtime
  const app = useMemo(() => appDocumentFor(documentId), [documentId])
  const onScreen = useArtifactView((s) => s.threadId)
  // The chat on screen holds this App: only then may a runtime started
  // before its chat had an id take that chat as its own (as the dock does).
  const found = Boolean(useThreadArtifacts().get(runtime.artifactId)?.length)
  // What this App's chrome calls a revision: the versions on screen.
  const versions = useThreadArtifacts().get(runtime.artifactId)
  const names = useMemo(() => versionName(versions), [versions])
  const surface = surfaceOf(runtime, runtime.holder)
  useEffect(() => {
    if (conversation === undefined && onScreen && found)
      useArtifactRuntimes.getState().adopt(id, onScreen)
  }, [id, conversation, onScreen, found])
  // A runtime with a known chat is elsewhere in any other chat, unsaved ones
  // included; one without is elsewhere wherever the chat on screen lacks it.
  const elsewhere = runtimeElsewhere(runtime, onScreen, found)
  return (
    <DocumentAppView
      app={app}
      pinnedPosition={pinnedPosition}
      initiallyRunning
      elsewhere={elsewhere}
      presentation={presentation}
      hosted
      {...(surface && { surface })}
      names={names}
      onStart={() => useArtifactRuntimes.getState().started(id)}
      onRevisions={(revisions) =>
        useArtifactRuntimes.getState().report(id, revisions)
      }
    />
  )
}

// A notebook's cells are its runtime too (D7): one frame per saved notebook,
// which the answer, a panel and the workspace each show in their own slot.
mountRuntimes({
  'theorem-app': { Runtime: AppRuntime },
  'theorem-observable': { Runtime: NotebookRuntime },
  'theorem-marimo': { Runtime: NotebookRuntime },
})

const AppPreviewArtifact: FC<RendererProps> = ({ artifact, latest }) => (
  <AppPreview artifact={artifact} latest={latest} />
)

/** A notebook: its document's head for the newest revision, the pinned one for an older. */
const ObservableArtifact: FC<RendererProps> = (props) => (
  <NotebookArtifact {...props} form="observable" />
)

const MarimoArtifact: FC<RendererProps> = (props) => (
  <NotebookArtifact {...props} form="marimo" />
)

/** A scene in its reply: the whole surface, wired to the conversation. */
const SceneReplyArtifact: FC<RendererProps> = ({ artifact }) =>
  artifact.scene ? (
    <SceneInReply scene={artifact.scene} />
  ) : (
    <TheoremCard
      artifact={artifact}
      reason="The scene payload could not be read"
    />
  )

/**
 * A scene filling a panel, in its full layout, wired to the same
 * conversation as its reply: Ask refers to the reply that carries this
 * revision, and Fix asks the agent in this thread. Kept open from another
 * chat, it is shown without either and offers the way back to its own chat,
 * so nothing it asks reaches the conversation on screen.
 */
const SceneArtifact: FC<RendererProps> = ({ artifact }) => {
  const messageId = useArtifactMessageId(artifact)
  const elsewhere = useContext(ArtifactElsewhere)
  if (artifact.scene && elsewhere)
    return <SceneFromElsewhere scene={artifact.scene} threadId={elsewhere} />
  return artifact.scene ? (
    <SceneInConversation
      scene={artifact.scene}
      messageId={messageId}
      placement="panel"
    />
  ) : (
    <TheoremCard
      artifact={artifact}
      reason="The scene payload could not be read"
    />
  )
}

const LiveMixedArtifactRenderer: FC<RendererProps> = ({ artifact }) => (
  <LiveMixedArtifact
    artifactId={artifact.artifactId}
    initialWire={artifact.mixedArtifact}
    title={artifact.title}
    inPanel
  />
)

const LazyOutputFrameArtifact = lazy(() =>
  import('./output-frame-renderer').then((m) => ({
    default: m.OutputFrameArtifact,
  })),
)

const OutputArtifact: FC<RendererProps> = (props) => (
  <Suspense
    fallback={
      <div
        role="status"
        className="rounded-lg border border-separator bg-raised px-3 py-2 text-xs text-ink-muted"
      >
        Loading interactive output…
      </div>
    }
  >
    <LazyOutputFrameArtifact {...props} />
  </Suspense>
)

mountRenderers(
  {
    'theorem-document.reply': DocumentCard,
    'theorem-document': DocumentArtifact,
    'theorem-code.excerpt': CodeExcerpt,
    'theorem-code': CodeArtifact,
    'theorem-diagram.reply': DiagramReply,
    'theorem-diagram': DiagramArtifact,
    'theorem-graph': GraphArtifact,
    'theorem-app.preview': AppPreviewArtifact,
    'theorem-app': AppArtifact,
    'theorem-observable': ObservableArtifact,
    'theorem-marimo': MarimoArtifact,
    'theorem-openui': OpenUIArtifact,
    'theorem-scene.reply': SceneReplyArtifact,
    'theorem-scene': SceneArtifact,
    'theorem-mixed-artifact': LiveMixedArtifactRenderer,
    'theorem-output': OutputArtifact,
    'theorem-mixed.reply': MixedArtifactReply,
    'theorem-mixed': MixedArtifactPanel,
  },
  {
    // A notebook carries its own line of status, Ask and Open, so the reply
    // shows it whole with no card around it.
    bare: [
      'theorem-scene.reply',
      'theorem-diagram.reply',
      'theorem-graph',
      'theorem-observable',
      'theorem-marimo',
      'theorem-mixed-artifact',
    ],
    cards: ['theorem-document.reply', 'theorem-mixed.reply'],
    fills: ['theorem-scene'],
  },
)

/** The Theorem card: what the artifact is, its summary, and why no renderer showed it. */
const TheoremCard: FC<{ artifact: TheoremArtifact; reason?: string }> = ({
  artifact,
  reason,
}) => (
  <div
    data-renderer={artifact.rendererId}
    data-contract={artifact.contractVersion}
    data-reason={reason}
    className="flex flex-col gap-3"
  >
    <p className="text-sm text-ink-muted">
      A preview isn't available for this result. Showing its summary.
    </p>
    <p className="whitespace-pre-wrap rounded-lg border border-separator bg-raised p-4 text-sm leading-6">
      {artifact.fallbackText}
    </p>
  </div>
)

/** Shows an artifact at a distance through whichever renderer the registry resolves. */
export const ArtifactView: FC<RendererProps & { distance: Distance }> = ({
  artifact,
  distance,
  latest,
}) => {
  const representation = representationOf(artifact, distance)
  const Renderer = rendererFor(representation)
  if (!Renderer)
    return (
      <TheoremCard
        artifact={artifact}
        reason={representation.passed.map((p) => p.reason).join('; ')}
      />
    )
  // The mount table is fixed at module load; the renderer is looked up, not made here.
  return createElement(Renderer, { artifact, latest })
}
