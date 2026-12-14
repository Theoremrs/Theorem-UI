// SOURCING: useCopyToClipboard and ui/button; what Copy and Download hand over comes from the registry's sourceOf;
// Save as page is save-as-page.tsx (an App only)
import { Menu } from '@base-ui/react/menu'
import { QueryClientContext } from '@tanstack/react-query'
import { FilePlus2 } from 'lucide-react'
import { useContext, useState } from 'react'
import type { ReactNode } from 'react'
import { Icon } from '@/components/icons'
import { ChromeMenuPopup, menuItem } from '@/components/shell/chrome-menu'
import { Button } from '@/components/ui/button'
import { BlockMessage } from '@/components/blocks/block-status'
import { useActiveProject } from '@/components/shell/projects'
import { useCopyToClipboard } from '@/hooks/use-copy-to-clipboard'
import { placeArtifactOnCanvas } from '@/lib/artifacts/mixed-artifact'
import { describeError } from '@/lib/theorem/client'
import { cn } from '@/lib/utils'
import { fileNameFor } from './artifact-model'
import type { TheoremArtifact } from './artifact-model'
import { representationOf, sourceOf } from './artifact-registry'
import { SaveAppAsPageDialog, SaveAsPage, SavedPage } from './save-as-page'

/**
 * Download a revision's source: the App as saved now for its newest
 * revision, the pinned source for an older one, the inline text otherwise.
 */
export async function download(
  artifact: TheoremArtifact,
  latest = true,
): Promise<void> {
  const source = sourceOf(artifact, latest)
  // Re-authorize every action; never fall back to a cached snapshot or an
  // empty inline placeholder after a failure.
  const content = await source.load()
  if (!content) throw new Error('There is no saved content to download.')
  const url = URL.createObjectURL(
    new Blob([content], { type: source.mediaType }),
  )
  try {
    const link = document.createElement('a')
    link.href = url
    link.download = fileNameFor(artifact, source.mediaType)
    link.click()
  } finally {
    URL.revokeObjectURL(url)
  }
}

/** Both the panel and conversation card report action failures in place. */
export function ArtifactActions({
  artifact,
  latest = true,
  copy = false,
  compact = false,
  collapseSecondary = false,
  extraMenuItems,
}: {
  artifact: TheoremArtifact
  /** Whether this is the artifact's newest revision in the thread. */
  latest?: boolean
  copy?: boolean
  compact?: boolean
  /** Group Download, Save as page, Place on canvas, and optional extraMenuItems into one `...` overflow menu on the tab line. */
  collapseSecondary?: boolean
  extraMenuItems?: ReactNode
}) {
  const queryClient = useContext(QueryClientContext)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string>()
  const [savePageOpen, setSavePageOpen] = useState(false)
  const [savedPage, setSavedPage] = useState<{
    entryId: string
    title: string
  }>()
  const fail = (failure: unknown) =>
    setError(describeError(failure, 'document'))
  const { isCopied, copyToClipboard, resetCopied } = useCopyToClipboard({
    onError: fail,
  })
  const source = sourceOf(artifact, latest)
  const noun = source.noun
  const isApp =
    representationOf(artifact, 'thing').contribution === 'theorem.app'
  const attempt = async (action: () => Promise<void>) => {
    setError(undefined)
    resetCopied()
    setPending(true)
    try {
      await action()
    } catch (failure) {
      fail(failure)
    } finally {
      setPending(false)
    }
  }
  const btnClass = compact ? 'size-7 p-1' : 'size-8 p-1.5'
  const iconClass = compact ? 'size-3.5' : 'size-4'
  return (
    <div className="flex items-center gap-0.5">
      {copy && (
        <CopySourceButton
          noun={noun}
          isCopied={isCopied}
          pending={pending}
          compact={compact}
          onClick={() =>
            void attempt(async () => copyToClipboard(await source.load()))
          }
        />
      )}
      {collapseSecondary ? (
        <>
          <Menu.Root>
            <Menu.Trigger
              render={
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="More artifact actions"
                  title="More artifact actions"
                  className={btnClass}
                />
              }
            >
              <Icon.More className={iconClass} />
            </Menu.Trigger>
            <Menu.Portal>
              <Menu.Positioner align="end" sideOffset={6} className="z-50">
                <ChromeMenuPopup className="min-w-48">
                  <Menu.Item
                    className={menuItem}
                    disabled={pending}
                    onClick={() => void attempt(() => download(artifact, latest))}
                  >
                    <Icon.Download className="size-3.5 text-ink-muted" />
                    {noun ? `Download ${noun}` : 'Download'}
                  </Menu.Item>
                  {isApp && (
                    <Menu.Item
                      className={menuItem}
                      disabled={!artifact.documentId}
                      onClick={() => {
                        setSavedPage(undefined)
                        setSavePageOpen(true)
                      }}
                    >
                      <FilePlus2 className="size-3.5 text-ink-muted" />
                      Save as page…
                    </Menu.Item>
                  )}
                  {queryClient ? (
                    <PlaceOnCanvasMenuItem
                      artifact={artifact}
                      queryClient={queryClient}
                      pending={pending}
                      attempt={attempt}
                    />
                  ) : null}
                  {extraMenuItems ? (
                    <>
                      <Menu.Separator className="my-1 h-px bg-separator" />
                      {extraMenuItems}
                    </>
                  ) : null}
                </ChromeMenuPopup>
              </Menu.Positioner>
            </Menu.Portal>
          </Menu.Root>
          {savedPage && <SavedPage {...savedPage} />}
          {savePageOpen && artifact.documentId && (
            <SaveAppAsPageDialog
              title={artifact.title}
              documentId={artifact.documentId}
              latest={latest}
              loadSource={() => sourceOf(artifact, true).load()}
              onClose={() => setSavePageOpen(false)}
              onSaved={setSavedPage}
            />
          )}
        </>
      ) : (
        <>
          <SaveAsPage artifact={artifact} latest={latest} compact={compact} />
          {queryClient ? (
            <PlaceOnCanvasAction
              artifact={artifact}
              queryClient={queryClient}
              pending={pending}
              compact={compact}
              attempt={attempt}
            />
          ) : null}
          <Button
            variant="ghost"
            size="icon"
            aria-label={noun ? `Download ${noun}` : 'Download'}
            title={
              noun
                ? `Download ${latest ? 'current saved' : "this revision's"} source; saved state is not included`
                : 'Download'
            }
            className={btnClass}
            disabled={pending}
            onClick={() => void attempt(() => download(artifact, latest))}
          >
            <Icon.Download className={iconClass} />
          </Button>
        </>
      )}
      {error && <BlockMessage tone="error">{error}</BlockMessage>}
    </div>
  )
}

function PlaceOnCanvasMenuItem({
  artifact,
  queryClient,
  pending,
  attempt,
}: {
  artifact: TheoremArtifact
  queryClient: NonNullable<React.ContextType<typeof QueryClientContext>>
  pending: boolean
  attempt: (action: () => Promise<void>) => Promise<void>
}) {
  const { project } = useActiveProject()
  const [placed, setPlaced] = useState(false)
  if (!project) return null
  return (
    <Menu.Item
      className={menuItem}
      disabled={pending}
      onClick={() =>
        void attempt(async () => {
          await placeArtifactOnCanvas({
            queryClient,
            projectId: project.projectId,
            projectTitle: project.title,
            embed: {
              kind:
                artifact.kind === 'mixed_artifact'
                  ? 'mixed_artifact'
                  : 'artifact',
              id: artifact.artifactId,
              title: artifact.title,
              documentId: artifact.documentId,
            },
          })
          setPlaced(true)
        })
      }
    >
      <Icon.Canvas className="size-3.5 text-ink-muted" />
      {placed ? 'Placed on canvas' : 'Place on canvas'}
    </Menu.Item>
  )
}

function PlaceOnCanvasAction({
  artifact,
  queryClient,
  pending,
  compact = false,
  attempt,
}: {
  artifact: TheoremArtifact
  queryClient: NonNullable<React.ContextType<typeof QueryClientContext>>
  pending: boolean
  compact?: boolean
  attempt: (action: () => Promise<void>) => Promise<void>
}) {
  const { project } = useActiveProject()
  const [placed, setPlaced] = useState(false)
  if (!project) return null
  return (
    <Button
      variant="ghost"
      size="icon"
      aria-label={placed ? 'Placed on canvas' : 'Place on canvas'}
      title={
        placed
          ? 'Placed on active project canvas'
          : 'Place a canonical reference on the active canvas'
      }
      className={compact ? 'size-7 p-1' : 'size-8 p-1.5'}
      disabled={pending}
      onClick={() =>
        void attempt(async () => {
          await placeArtifactOnCanvas({
            queryClient,
            projectId: project.projectId,
            projectTitle: project.title,
            embed: {
              kind:
                artifact.kind === 'mixed_artifact'
                  ? 'mixed_artifact'
                  : 'artifact',
              id: artifact.artifactId,
              title: artifact.title,
              documentId: artifact.documentId,
            },
          })
          setPlaced(true)
        })
      }
    >
      <Icon.Canvas className={compact ? 'size-3.5' : 'size-4'} />
    </Button>
  )
}

function CopySourceButton({
  noun,
  isCopied,
  pending,
  compact = false,
  onClick,
}: {
  noun: string
  isCopied: boolean
  pending: boolean
  compact?: boolean
  onClick: () => void
}) {
  const iconSize = compact ? 'size-3.5' : 'size-4'
  return (
    <Button
      variant="ghost"
      size="icon"
      aria-label={isCopied ? 'Copied' : noun ? `Copy ${noun}` : 'Copy'}
      title={noun ? `Copy ${noun}` : 'Copy'}
      className={compact ? 'size-7 p-1' : 'size-8 p-1.5'}
      disabled={pending}
      onClick={onClick}
    >
      {isCopied ? (
        <Icon.Copied
          className={cn(
            iconSize,
            'animate-in fade-in zoom-in-30 -spin-in-20 ease-lift duration-(--duration-lift)',
          )}
        />
      ) : (
        <Icon.Copy className={cn(iconSize, 'animate-in fade-in zoom-in-75')} />
      )}
    </Button>
  )
}
