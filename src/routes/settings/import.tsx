// SOURCING: coss ui Tabs, Input, Badge, Empty; the settings frame (Twenty's import page: pick a source, then a list of past imports with their state); lib/theorem/imports (Theorem runs RustyRed's extraction and indexes the result into the project)
import { createFileRoute } from '@tanstack/react-router'
import { useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { Alert, AlertDescription, AlertTitle } from '@/components/coss/alert'
import { Badge } from '@/components/coss/badge'
import { Empty, EmptyDescription, EmptyTitle } from '@/components/coss/empty'
import { Input } from '@/components/coss/input'
import { Tabs, TabsList, TabsPanel, TabsTab } from '@/components/coss/tabs'
import { Icon } from '@/components/icons'
import {
  SettingsBox,
  SettingsPage,
  SettingsRow,
  SettingsSection,
} from '@/components/settings/settings-frame'
import { useActiveProject } from '@/components/shell/projects'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { describeError } from '@/lib/theorem/client'
import {
  isImportRefusal,
  isRunning,
  searchNotice,
  useImportMutations,
  useImports,
} from '@/lib/theorem/imports'
import type {
  ImportRecord,
  ImportStatus,
  RecallUnavailable,
} from '@/lib/theorem/imports'

export const Route = createFileRoute('/settings/import')({
  component: ImportSettings,
})

/** The file types Theorem's extraction reads. */
const ACCEPT = '.pdf,.docx,.md,.markdown,.txt,.html,.htm,.csv,.json'

function ImportSettings() {
  const { project, isPending, error } = useActiveProject()
  const imports = useImports(project?.projectId)
  const refusal = isImportRefusal(imports.data) ? imports.data : undefined
  const list =
    imports.data && !isImportRefusal(imports.data) ? imports.data : undefined
  const unsearchable = imports.error ? undefined : searchNotice(list)
  const hideRecallPromise = Boolean(
    imports.error || refusal || list?.recallUnavailable,
  )
  return (
    <SettingsPage
      title="Import context"
      description={
        project
          ? `Bring pages, files, notes and chat exports into ${project.title}. Theorem extracts and indexes them as your context, ${hideRecallPromise ? '' : 'your chats recall the parts that matter without you attaching anything, '}and your own statements in them can update your UserModel.`
          : 'Bring pages, files, notes and chat exports into a project as context.'
      }
    >
      {project ? (
        <>
          <AddImport projectId={project.projectId} />
          <ImportList
            projectId={project.projectId}
            query={imports}
            unsearchable={unsearchable}
            hideRecallPromise={hideRecallPromise}
          />
        </>
      ) : error ? (
        <Empty className="rounded-lg border border-separator">
          <EmptyTitle>Theorem is unreachable</EmptyTitle>
          <EmptyDescription>{describeError(error)}</EmptyDescription>
        </Empty>
      ) : (
        !isPending && (
          <Empty className="rounded-lg border border-separator">
            <EmptyTitle>No project yet</EmptyTitle>
            <EmptyDescription>
              Imports belong to a project. Create one from the sidebar first.
            </EmptyDescription>
          </Empty>
        )
      )}
    </SettingsPage>
  )
}

function AddImport({ projectId }: { projectId: string }) {
  const { start, startFile } = useImportMutations(projectId)
  const [url, setUrl] = useState('')
  const [title, setTitle] = useState('')
  const [text, setText] = useState('')
  const fileInput = useRef<HTMLInputElement>(null)
  const pending = start.isPending || startFile.isPending
  const error = start.error ?? startFile.error

  const submit = (event: FormEvent, run: () => void) => {
    event.preventDefault()
    run()
  }

  return (
    <SettingsSection
      title="Add"
      description="A link, a file (a ChatGPT or Claude export's conversations.json works too) or pasted text."
    >
      <Tabs defaultValue="url" className="gap-3">
        <TabsList className="self-start">
          <TabsTab value="url" className="gap-1.5">
            <Icon.Link className="size-3.5" />
            Link
          </TabsTab>
          <TabsTab value="file" className="gap-1.5">
            <Icon.Attachment className="size-3.5" />
            File
          </TabsTab>
          <TabsTab value="text" className="gap-1.5">
            <Icon.Article className="size-3.5" />
            Text
          </TabsTab>
        </TabsList>
        <TabsPanel value="url">
          <form
            className="flex gap-2"
            onSubmit={(event) =>
              submit(event, () =>
                start.mutate(
                  { kind: 'url', url: url.trim() },
                  { onSuccess: () => setUrl('') },
                ),
              )
            }
          >
            <Input
              type="url"
              required
              placeholder="https://..."
              aria-label="Page address"
              value={url}
              onChange={(event) => setUrl(event.target.value)}
              className="flex-1"
            />
            <Button
              type="submit"
              className="h-9"
              disabled={!url.trim() || pending}
            >
              Import
            </Button>
          </form>
        </TabsPanel>
        <TabsPanel value="file">
          <button
            type="button"
            onClick={() => fileInput.current?.click()}
            disabled={pending}
            className="flex w-full flex-col items-center gap-1 rounded-lg border border-dashed border-separator px-4 py-6 text-sm text-ink-muted outline-none hover:bg-hover focus-visible:outline-2 focus-visible:outline-focus disabled:opacity-50"
          >
            <Icon.Attachment className="size-4" />
            {startFile.isPending ? 'Uploading...' : 'Choose a file'}
            <span className="text-xs text-ink-faint">
              PDF, Word, Markdown, text, HTML, CSV or JSON
            </span>
          </button>
          <input
            ref={fileInput}
            type="file"
            accept={ACCEPT}
            hidden
            onChange={(event) => {
              const file = event.target.files?.[0]
              event.target.value = ''
              if (file) startFile.mutate(file)
            }}
          />
        </TabsPanel>
        <TabsPanel value="text">
          <form
            className="flex flex-col gap-2"
            onSubmit={(event) =>
              submit(event, () =>
                start.mutate(
                  { kind: 'text', title: title.trim() || 'Pasted note', text },
                  {
                    onSuccess: () => {
                      setTitle('')
                      setText('')
                    },
                  },
                ),
              )
            }
          >
            <Input
              placeholder="Title"
              aria-label="Title"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
            />
            <Textarea
              rows={6}
              placeholder="Paste notes, a transcript, a spec..."
              aria-label="Text"
              value={text}
              onChange={(event) => setText(event.target.value)}
            />
            <Button
              type="submit"
              className="self-end"
              disabled={!text.trim() || pending}
            >
              Import
            </Button>
          </form>
        </TabsPanel>
      </Tabs>
      {error && <p className="text-sm text-redwood">{describeError(error)}</p>}
    </SettingsSection>
  )
}

const STATUS: Record<
  ImportStatus,
  { label: string; variant: 'secondary' | 'info' | 'success' | 'error' }
> = {
  queued: { label: 'Queued', variant: 'secondary' },
  extracting: { label: 'Extracting', variant: 'info' },
  indexing: { label: 'Indexing', variant: 'info' },
  ready: { label: 'Ready', variant: 'success' },
  failed: { label: 'Failed', variant: 'error' },
}

const KIND_MARK = {
  url: Icon.Link,
  upload: Icon.Attachment,
  text: Icon.Article,
} as const

function describeUserModel(record: ImportRecord) {
  const model = record.userModel
  if (!model) return undefined
  if (model.state === 'pending') return 'Reading for your UserModel...'
  if (model.state === 'failed') return 'Your UserModel was not updated'
  if (model.state !== 'applied') return undefined
  if (!model.applied && !model.held) return 'Nothing about you to note'
  return [
    model.applied && `${model.applied} added to your UserModel`,
    model.held && `${model.held} kept as evidence`,
  ]
    .filter(Boolean)
    .join(', ')
}

function describe(record: ImportRecord) {
  if (record.status === 'failed')
    return record.error?.detail ?? record.error?.code
  const parts = [record.origin]
  if (record.status === 'ready' && record.chunks)
    parts.push(`${record.chunks} passages`)
  parts.push(describeUserModel(record))
  return parts.filter(Boolean).join(' · ')
}

const SEARCH_STATE: Record<RecallUnavailable, string> = {
  not_set_up: 'Search for imports is not set up on this Theorem.',
  starting: 'Search is still starting.',
  failed: 'Search is not working at the moment.',
}

function ImportList({
  projectId,
  query,
  unsearchable,
  hideRecallPromise,
}: {
  projectId: string
  query: ReturnType<typeof useImports>
  unsearchable: RecallUnavailable | undefined
  hideRecallPromise: boolean
}) {
  const { data, error, isPending, isFetching, refetch } = query
  const { remove } = useImportMutations(projectId)
  const refusal = isImportRefusal(data) ? data : undefined
  const list = data && !isImportRefusal(data) ? data : undefined
  const imports = list?.items
  const activeError = error ?? refusal?.error
  const terminal = Boolean(!error && refusal)
  const unavailable =
    !error &&
    (refusal?.refusal === 'not-served' || refusal?.refusal === 'no-project')
      ? refusal.refusal
      : undefined
  const keepList = Boolean(error && list)
  const reason =
    unsearchable && Object.hasOwn(SEARCH_STATE, unsearchable)
      ? SEARCH_STATE[unsearchable]
      : undefined
  const failure =
    unavailable === 'not-served'
      ? 'This Theorem does not import yet'
      : unavailable === 'no-project'
        ? 'Theorem no longer has this project'
        : 'Theorem did not list the imports'

  return (
    <SettingsSection
      title="Imported"
      description={
        hideRecallPromise
          ? 'What you have brought into this project.'
          : 'What your chats can draw on.'
      }
    >
      {unsearchable && (
        <Alert variant="warning" role="status">
          <AlertTitle>
            Your imports are saved, but search is unavailable
          </AlertTitle>
          <AlertDescription>
            {reason && <p>{reason}</p>}
            <p>
              Until it works, chats will not recall them, except through a
              primary agent whose knowledge is set to Lexical search.
            </p>
          </AlertDescription>
        </Alert>
      )}
      {/* A transient reload failure leaves the loaded list on screen, and focus in it. */}
      {error && keepList && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-1">
          <p role="alert" className="text-sm text-error-ink">
            {failure}, so this list may be out of date. {describeError(error)}
          </p>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            className="aria-busy:opacity-50"
            aria-busy={isFetching}
            onClick={() => {
              void refetch({ cancelRefetch: false })
            }}
          >
            Try again
          </Button>
        </div>
      )}
      {activeError && !keepList ? (
        <Empty className="rounded-lg border border-separator">
          <EmptyTitle>{failure}</EmptyTitle>
          <EmptyDescription>
            {unavailable === 'not-served'
              ? 'Until it does, attach a file to a message to put it in that turn.'
              : describeError(activeError)}
          </EmptyDescription>
          {!terminal && (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              className="aria-busy:opacity-50"
              aria-busy={isFetching}
              onClick={() => {
                void refetch({ cancelRefetch: false })
              }}
            >
              Try again
            </Button>
          )}
        </Empty>
      ) : isPending ? (
        <p className="px-1 text-sm text-ink-muted">Loading...</p>
      ) : !imports?.length ? (
        <p className="px-1 text-sm text-ink-muted">
          Nothing imported into this project yet.
        </p>
      ) : (
        <SettingsBox>
          {imports.map((record) => (
            <SettingsRow
              key={record.importId}
              Mark={KIND_MARK[record.kind]}
              title={
                <span className="flex items-center gap-2">
                  <span className="truncate">{record.title}</span>
                  <Badge variant={STATUS[record.status].variant} size="sm">
                    {STATUS[record.status].label}
                  </Badge>
                </span>
              }
              description={describe(record)}
            >
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={`Remove ${record.title}`}
                disabled={isRunning(record) || remove.isPending}
                onClick={() => remove.mutate(record.importId)}
              >
                <Icon.Delete className="size-3.5" />
              </Button>
            </SettingsRow>
          ))}
        </SettingsBox>
      )}
    </SettingsSection>
  )
}
