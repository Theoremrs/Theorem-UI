// SOURCING: coss ui Badge, Empty; the settings frame (Twenty's list of past imports with their state); lib/theorem/imports
import { Alert, AlertDescription, AlertTitle } from '@/components/coss/alert'
import { Badge } from '@/components/coss/badge'
import { Empty, EmptyDescription, EmptyTitle } from '@/components/coss/empty'
import { Icon } from '@/components/icons'
import {
  SettingsBox,
  SettingsRow,
  SettingsSection,
} from '@/components/settings/settings-frame'
import { TechnicalDetail } from '@/components/sources/technical-detail'
import { Button } from '@/components/ui/button'
import { describeError } from '@/lib/theorem/client'
import {
  isImportRefusal,
  isRunning,
  useImportMutations,
  useImports,
} from '@/lib/theorem/imports'
import type { ImportRecord, ImportStatus, RecallUnavailable } from '@/lib/theorem/imports'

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

/**
 * What is wrong, in the server's words for the person: of a failed import, or of
 * one waiting on something only they can do. Never the code.
 */
function ImportTrouble({ record }: { record: ImportRecord }) {
  const error = record.error
  const said = error?.message ?? error?.detail
  return (
    <span className="flex flex-col gap-1">
      <span>{said ?? 'This import did not finish.'}</span>
      <TechnicalDetail
        text={[
          error?.message ? error.detail : undefined,
          error?.technicalDetail,
        ]}
      />
    </span>
  )
}

function describe(record: ImportRecord) {
  if (record.status === 'failed' || record.error)
    return <ImportTrouble record={record} />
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

export function ImportList({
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
