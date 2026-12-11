// Contextual Floating Inspector (CW-03, CW-13, SPEC §5.5).
// Closed at rest (zero permanent 384px sidebar tax). Opens on demand, prioritizes
// Parameters and Output first, and places raw schemas, triggers, Graph Lisp, and
// internal IDs inside native `<details>` disclosures so the default surface stays quiet.
import { javascript } from '@codemirror/lang-javascript'
import { json } from '@codemirror/lang-json'
import CodeMirror, { EditorView } from '@uiw/react-codemirror'
import type { Extension } from '@uiw/react-codemirror'
import { Pin, PinOff, SplitSquareHorizontal, Trash2, X } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Checkbox } from '@/components/coss/checkbox'
import { Input } from '@/components/coss/input'
import { Label } from '@/components/coss/label'
import { Tabs, TabsList, TabsPanel, TabsTab } from '@/components/coss/tabs'
import { Button } from '@/components/ui/button'
import { useFloatingComposerInset } from '@/components/shell/composer-float'
import { useCodeMirrorTheme } from '@/lib/codemirror-theme'
import type { ProgramNode } from '@/lib/program/contracts'
import {
  declaredParameters,
  formatDisplayLabel,
  isLongParameter,
  type Parameter,
} from '@/lib/program/parameters'
import { useProgramDoc } from '@/lib/program/store'
import { cn } from '@/lib/utils'
import { ComputePanel } from './compute-panel'
import { NodeInspector } from './node-inspector'
import { ParameterWidgets } from './parameter-widgets'
import { RunRail } from './run-rail'
import { Labeled } from './section'
import { WorkbenchOutputStage } from './workbench-output-stage'

const CODE_THEME = EditorView.theme({
  '&': { fontSize: '12px', maxHeight: '18rem' },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { overflow: 'auto' },
  '.cm-content, .cm-gutter': { minHeight: '6rem' },
})

const JS_LANG = javascript()
const JSON_LANG = json()
const PLAIN_LANG: Extension = []

function PrimaryCodeEditor({
  nodeId,
  parameter,
  value,
}: {
  nodeId: string
  parameter: Parameter
  value: unknown
}) {
  const setParameter = useProgramDoc((doc) => doc.setParameter)
  const theme = useCodeMirrorTheme()
  const isCode = parameter.control === 'code'
  const shown = isCode
    ? typeof value === 'string'
      ? value
      : ''
    : JSON.stringify(value ?? {}, null, 2)
  const [text, setText] = useState(shown)
  const [seen, setSeen] = useState(shown)
  if (seen !== shown) {
    setSeen(shown)
    setText(shown)
  }
  const [invalid, setInvalid] = useState(false)

  const extensions = useMemo(
    () => [
      !isCode
        ? JSON_LANG
        : parameter.language === 'javascript'
          ? JS_LANG
          : PLAIN_LANG,
      EditorView.lineWrapping,
      CODE_THEME,
      EditorView.contentAttributes.of({ 'aria-label': parameter.title }),
    ],
    [isCode, parameter.language, parameter.title],
  )

  const commit = () => {
    if (isCode) {
      setParameter(nodeId, parameter.name, text || undefined)
      return
    }
    try {
      setParameter(nodeId, parameter.name, JSON.parse(text))
      setInvalid(false)
    } catch {
      setInvalid(true)
    }
  }

  return (
    <Labeled label={parameter.title}>
      <CodeMirror
        className="w-full overflow-hidden rounded-lg border border-separator focus-within:border-focus"
        value={text}
        onChange={setText}
        onBlur={commit}
        extensions={extensions}
        theme={theme}
        basicSetup={{
          lineNumbers: isCode,
          foldGutter: false,
          highlightActiveLine: false,
          highlightActiveLineGutter: false,
        }}
      />
      {invalid && (
        <p role="alert" className="text-[11px] text-destructive">
          Enter valid JSON before leaving this field.
        </p>
      )}
    </Labeled>
  )
}

/** Filters out internal storage IDs from the primary parameter surface (still editable in Advanced). */
function PrimaryParameters({ node }: { node: ProgramNode }) {
  const edges = useProgramDoc((doc) => doc.program?.edges)
  const wiredInputs = useMemo(() => {
    const set = new Set<string>()
    for (const edge of edges ?? []) {
      if (edge.to_node === node.id) set.add(edge.to_port)
    }
    return set
  }, [edges, node.id])
  const declared = declaredParameters(node)
  const primaryLong = declared.filter(
    (p) =>
      isLongParameter(p) &&
      p.name !== 'parameters' &&
      p.name !== 'artifact_id' &&
      p.name !== 'artifactId',
  )
  const primaryShort = declared.filter(
    (p) =>
      !isLongParameter(p) &&
      p.name !== 'artifact_id' &&
      p.name !== 'artifactId' &&
      !wiredInputs.has(p.name),
  )

  const setIdentity = useProgramDoc((doc) => doc.setIdentity)
  const program = useProgramDoc((doc) => doc.program)

  return (
    <div className="flex flex-col gap-3 p-3.5 text-xs">
      {primaryShort.length > 0 && (
        <ParameterWidgets
          node={node}
          compact={false}
          exclude={['artifact_id', 'artifactId']}
        />
      )}
      {primaryLong.map((param) => (
        <PrimaryCodeEditor
          key={`${node.id}:${param.name}`}
          nodeId={node.id}
          parameter={param}
          value={node.parameters?.[param.name]}
        />
      ))}
      {primaryShort.length === 0 && primaryLong.length === 0 && (
        <p className="rounded-lg border border-dashed border-separator bg-sheet/50 p-3 text-xs text-ink-muted">
          This operator takes its inputs directly from connected wires. Expand{' '}
          <span className="font-medium text-ink">Advanced &amp; contracts</span>{' '}
          below to view raw fields or receipts.
        </p>
      )}

      {program && (
        <details className="mt-1 rounded-lg border border-separator/70 bg-sheet/40">
          <summary className="cursor-pointer px-3 py-2 text-xs font-medium text-ink-muted select-none hover:text-ink">
            Canvas identity
          </summary>
          <div className="space-y-2 border-t border-separator/70 p-3">
            <Labeled label="Canvas name">
              <Input
                size="sm"
                value={program.name}
                onChange={(e) => setIdentity({ name: e.target.value })}
              />
            </Labeled>
            <Labeled label="Purpose">
              <Input
                size="sm"
                placeholder="What does this canvas do?"
                value={program.intent}
                onChange={(e) => setIdentity({ intent: e.target.value })}
              />
            </Labeled>
          </div>
        </details>
      )}
    </div>
  )
}

function LazyDisclosure({
  title,
  children,
}: {
  title: string
  children: React.ReactNode
}) {
  const [expanded, setExpanded] = useState(false)
  return (
    <details
      className="rounded-lg border border-separator/70 bg-sheet/40"
      onToggle={(event) => setExpanded(event.currentTarget.open)}
    >
      <summary className="cursor-pointer px-3 py-2 text-xs font-medium text-ink-muted select-none hover:text-ink">
        {title}
      </summary>
      {expanded && (
        <div className="border-t border-separator/70">{children}</div>
      )}
    </details>
  )
}

export function ContextualInspector({
  open,
  pinned,
  docked = false,
  onClose,
  onTogglePin,
  onOpenSplit,
  onRun,
  running,
}: {
  open: boolean
  pinned: boolean
  /** When true (Split/Output view), renders as a flex sibling instead of floating over outputs. */
  docked?: boolean
  onClose: () => void
  onTogglePin: () => void
  onOpenSplit: () => void
  onRun: () => void
  running: boolean
}) {
  const selected = useProgramDoc((doc) => doc.selected)
  const node = useProgramDoc((doc) =>
    doc.program?.nodes.find((candidate) => candidate.id === doc.selected),
  )
  const patchNode = useProgramDoc((doc) => doc.patchNode)
  const removeNode = useProgramDoc((doc) => doc.removeNode)
  const [tab, setTab] = useState<'parameters' | 'output'>('parameters')
  const composerInset = useFloatingComposerInset(0)

  if (!open) return null

  const bottomClearance = composerInset.visible
    ? Math.round(composerInset.bottomPx + 72)
    : 76

  return (
    <aside
      data-slot="contextual-inspector"
      aria-label={
        node
          ? `Inspector for ${node.contract?.name || formatDisplayLabel(node.id)}`
          : 'Canvas inspector'
      }
      style={
        docked
          ? { paddingBottom: `${bottomClearance}px` }
          : { bottom: `${bottomClearance}px` }
      }
      className={cn(
        docked
          ? 'flex h-full w-[min(340px,36vw)] shrink-0 flex-col overflow-hidden border-l border-separator bg-raised text-ink'
          : 'pointer-events-auto fixed top-14 right-3 z-20 flex w-[min(360px,calc(100vw-24px))] flex-col overflow-hidden rounded-xl border border-separator bg-raised/95 text-ink shadow-xl backdrop-blur-md max-md:inset-x-3 max-md:top-auto max-md:max-h-[52dvh] max-md:w-auto',
      )}
    >
      {/* Clean operator header */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-separator px-3.5 py-2.5">
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-sm font-semibold text-ink">
            {node
              ? node.contract?.name || formatDisplayLabel(node.id)
              : 'Canvas inspector'}
          </h2>
          {node && (
            <div className="mt-1 flex items-center gap-3">
              <Label className="gap-1.5 text-[11px] font-normal text-ink-muted">
                <Checkbox
                  checked={node.bypassed}
                  onCheckedChange={(bypassed) =>
                    patchNode(node.id, { bypassed: Boolean(bypassed) })
                  }
                />
                Bypass
              </Label>
              <Label className="gap-1.5 text-[11px] font-normal text-ink-muted">
                <Checkbox
                  checked={node.muted}
                  onCheckedChange={(muted) =>
                    patchNode(node.id, { muted: Boolean(muted) })
                  }
                />
                Mute
              </Label>
            </div>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          {node && (
            <Button
              type="button"
              size="icon-xs"
              variant="ghost"
              aria-label={`Delete ${node.contract?.name || node.id}`}
              title="Delete operator"
              className="text-ink-muted hover:text-destructive"
              onClick={() => removeNode(node.id)}
            >
              <Trash2 className="size-3.5" />
            </Button>
          )}
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            aria-pressed={pinned}
            aria-label={pinned ? 'Unpin inspector' : 'Pin inspector'}
            title={pinned ? 'Unpin inspector' : 'Keep open while switching nodes'}
            onClick={onTogglePin}
            className={cn(
              'text-ink-muted hover:text-ink',
              pinned && 'bg-selected text-ink',
            )}
          >
            {pinned ? (
              <PinOff className="size-3.5" />
            ) : (
              <Pin className="size-3.5" />
            )}
          </Button>
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            aria-label="Close inspector"
            title="Close inspector"
            onClick={onClose}
            className="text-ink-muted hover:text-ink"
          >
            <X className="size-3.5" />
          </Button>
        </div>
      </div>

      {/* Primary tabs: Parameters & Output */}
      <Tabs
        value={tab}
        onValueChange={(next) => setTab(next as 'parameters' | 'output')}
        className="flex min-h-0 flex-1 flex-col gap-0"
      >
        <div className="flex shrink-0 items-center justify-between border-b border-separator px-2">
          <TabsList variant="underline" className="gap-1">
            <TabsTab value="parameters">Parameters</TabsTab>
            <TabsTab value="output">Output</TabsTab>
          </TabsList>
          <Button
            type="button"
            size="xs"
            variant="ghost"
            onClick={onOpenSplit}
            className="h-7 gap-1 px-2 text-[11px] text-ink-muted hover:text-ink"
          >
            <SplitSquareHorizontal className="size-3" />
            Split view
          </Button>
        </div>

        <TabsPanel
          value="parameters"
          className="min-h-0 flex-1 overflow-y-auto [overscroll-behavior:contain] [scrollbar-gutter:stable]"
        >
          {node ? (
            <PrimaryParameters node={node} />
          ) : (
            <div className="p-4 text-xs text-ink-muted">
              Select an operator on the canvas to configure its parameters, or
              expand execution settings below.
            </div>
          )}

          {/* Secondary diagnostics tucked behind lazy native disclosures */}
          <div className="space-y-2 border-t border-separator/80 p-3">
            <LazyDisclosure title="Run log & triggers">
              <RunRail />
            </LazyDisclosure>

            {selected && (
              <LazyDisclosure title="Node details & contracts">
                <NodeInspector />
              </LazyDisclosure>
            )}

            <LazyDisclosure title="Developer tools (Graph Lisp)">
              <ComputePanel />
            </LazyDisclosure>
          </div>
        </TabsPanel>

        <TabsPanel
          value="output"
          className="min-h-0 flex-1 overflow-hidden"
        >
          <WorkbenchOutputStage compact onRun={onRun} running={running} />
        </TabsPanel>
      </Tabs>
    </aside>
  )
}
