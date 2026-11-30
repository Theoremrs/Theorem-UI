// SOURCING: lib/resources preview and open through ./use-resource; the contribution registry's `preview` kind (resolveHandler) so a context-specific renderer can enrich a kind's preview, with the Records field renderer (components/records/fields FieldDisplay) as the shipped one for records (DATA-01); the owner-reported dependencies a preview carries, in components/views DependencyList (also when the resource is not there); the app's Button.
import type { ComponentType } from 'react'
import { createElement, useState } from 'react'
import { Button } from '@/components/ui/button'
import { DependencyList } from '@/components/views/dependency-list'
import { commandById, executeCommand } from '@/lib/commands/registry'
import { resolveHandler } from '@/lib/contributions/registry'
import type { PreviewData } from '@/lib/resources/provider'
import { STATE_DETAIL, STATE_LABEL } from '@/lib/resources/state'
import { serveKeys } from '@/lib/resources/types'
import type { ResourceRef } from '@/lib/resources/types'
import { openResource } from './open-resource'
import { ProducedPanel, ReferencesPanel } from './references-panel'
import { usePreview } from './use-resource'

export type PreviewRendererProps = {
  resourceRef: ResourceRef
  preview: PreviewData
}

/** The renderer a `preview` contribution supplies for this kind, narrowest key first. */
function rendererFor(
  ref: ResourceRef,
): ComponentType<PreviewRendererProps> | undefined {
  for (const serves of serveKeys(ref.resource)) {
    const found = resolveHandler('preview', serves, { resourceKey: undefined })
    if (found.handler?.Component) return found.handler.Component
  }
  return undefined
}

/** Title, type, excerpt and fields: what every kind shows when nothing richer is registered. */
export function DefaultPreviewBody({ preview }: { preview: PreviewData }) {
  return (
    <div className="flex flex-col gap-1.5">
      {preview.excerpt && (
        <p className="line-clamp-6 whitespace-pre-wrap text-sm text-ink-muted">
          {preview.excerpt}
        </p>
      )}
      {preview.fields && preview.fields.length > 0 && (
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs">
          {preview.fields.map((field) => (
            <div key={field.key} className="contents">
              <dt className="text-ink-muted">{field.label}</dt>
              <dd className="min-w-0 truncate text-ink">
                {field.value === undefined ||
                field.value === null ||
                field.value === '' ? (
                  <span className="text-ink-faint">Not recorded</span>
                ) : (
                  String(field.value)
                )}
              </dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  )
}

/**
 * The compact preview of a resource with an explicit Open button. Nothing is
 * read until `enabled`. A resource that is not ready says so in plain words
 * and shows nothing it remembered.
 */
/** Work's command, reached by id so this layer does not depend on Work. */
const MAKE_WORK = 'theorem.work.create-from'

/**
 * What a resource came from and what refers to it, read only when asked. An
 * artifact's provenance is its outgoing references: its producing run, its
 * source revisions and inputs (ART-02); each opens through the same
 * reference contract as anything else.
 */
/** Kinds that produce artifacts: a run, a document, a work item. Their results are incoming provenance. */
const PRODUCES = new Set([
  'run',
  'document',
  'graph-object',
  'work-item',
  'file',
])

type Shown = 'outgoing' | 'incoming' | 'produced'

function Related({ resourceRef }: { resourceRef: ResourceRef }) {
  const [shown, setShown] = useState<Shown>()
  const artifact = resourceRef.resource.kind === 'artifact'
  const produces = PRODUCES.has(resourceRef.resource.kind)
  const toggle = (next: Shown) =>
    setShown((current) => (current === next ? undefined : next))
  return (
    <div className="flex flex-col gap-1">
      <div className="flex gap-1">
        <Button
          size="sm"
          variant="ghost"
          aria-pressed={shown === 'outgoing'}
          onClick={() => toggle('outgoing')}
        >
          {artifact ? 'Made from' : 'Refers to'}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          aria-pressed={shown === 'incoming'}
          onClick={() => toggle('incoming')}
        >
          Referenced by
        </Button>
        {produces && (
          <Button
            size="sm"
            variant="ghost"
            aria-pressed={shown === 'produced'}
            onClick={() => toggle('produced')}
          >
            Produced
          </Button>
        )}
      </div>
      {shown && (
        <div className="max-h-60 overflow-y-auto">
          {shown === 'produced' ? (
            <ProducedPanel target={resourceRef} />
          ) : (
            <ReferencesPanel target={resourceRef} direction={shown} />
          )}
        </div>
      )}
    </div>
  )
}

export function ResourcePreview({
  resourceRef,
  enabled = true,
}: {
  resourceRef: ResourceRef
  enabled?: boolean
}) {
  const view = usePreview(resourceRef, enabled)
  const [refusal, setRefusal] = useState<string>()
  if (view.status === 'loading')
    return (
      <p role="status" className="text-sm text-ink-muted">
        Loading preview…
      </p>
    )
  if (view.status !== 'ready')
    return (
      <div role="status" className="flex flex-col gap-1 text-sm">
        <strong>{STATE_LABEL[view.status]}</strong>
        <span className="text-ink-muted">{STATE_DETAIL[view.status]}</span>
        {view.tombstone?.kindLabel && (
          <span className="text-xs text-ink-muted">
            {view.tombstone.kindLabel}
          </span>
        )}
        {view.dependencies && view.dependencies.length > 0 && (
          <DependencyList dependencies={view.dependencies} />
        )}
      </div>
    )
  const renderer = rendererFor(resourceRef)
  const { preview } = view
  return (
    <section
      className="flex w-72 max-w-full flex-col gap-2"
      aria-label={`Preview of ${preview.title}`}
    >
      <header className="flex flex-col">
        <span className="text-xs text-ink-muted">{preview.typeLabel}</span>
        <h3 className="text-sm font-medium text-ink">{preview.title}</h3>
      </header>
      {renderer ? (
        createElement(renderer, { resourceRef, preview })
      ) : (
        <DefaultPreviewBody preview={preview} />
      )}
      {preview.dependencies && preview.dependencies.length > 0 && (
        <DependencyList dependencies={preview.dependencies} />
      )}
      {refusal && (
        <p role="alert" className="text-xs text-ink-muted">
          {refusal}
        </p>
      )}
      <Related resourceRef={resourceRef} />
      <div className="flex gap-2">
        <Button
          size="sm"
          variant="outline"
          onClick={() => void openResource(resourceRef).then(setRefusal)}
        >
          Open
        </Button>
        {commandById(MAKE_WORK) && (
          <Button
            size="sm"
            variant="ghost"
            onClick={() =>
              void executeCommand(
                MAKE_WORK,
                { ref: resourceRef },
                { focus: 'none', path: window.location.pathname },
                'menu',
              ).then((result) => {
                if (!result.ok) setRefusal(result.message)
              })
            }
          >
            Make work item
          </Button>
        )}
      </div>
    </section>
  )
}
