// SOURCING: @tanstack/react-query via lib/theorem/releases (the release service's status, read again while the page is open), the settings frame and Observe's rows, marks and table cells. The page shows what the service reports and decides nothing.
import { Link } from '@tanstack/react-router'
import type { ReactNode } from 'react'
import { Button, buttonVariants } from '@/components/ui/button'
import { describeError, hasStatus, isSignedOut } from '@/lib/theorem/client'
import {
  ENGINE,
  RELEASES_REFRESH_MS,
  UI,
  isRefused,
  isWebLink,
  useReleaseStatus,
} from '@/lib/theorem/releases'
import type {
  Release,
  ReleaseBuild,
  ReleaseEnvironment,
  ReleaseStatus,
  ReleaseSteps,
  UnreadableRelease,
} from '@/lib/theorem/releases'
import { formatSpan } from '@/lib/theorem/observe'
import { signInHref } from '@/lib/theorem/sign-in'
import { cn } from '@/lib/utils'
import { SettingsBox, SettingsPage, SettingsSection } from '../settings-frame'
import { Freshness, clock, num, td, th } from '../observe/parts'
import { Count, EmptyRow, Notice, Row, State } from '../observe/rows'
import type { Tone } from '../observe/rows'

const link =
  'rounded-sm text-link underline-offset-2 outline-none hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus'
/** A cell whose text may run to several lines. */
const prose = 'min-w-64 px-3 py-1.5 align-baseline'
const REPOSITORIES = [ENGINE, UI]
const TITLES: Partial<Record<string, string>> = {
  development: 'Previews',
  integration: 'Integration',
  production: 'Production',
}

const TONES: Partial<Record<string, Tone>> = {
  passed: 'ok',
  observed: 'ok',
  current: 'ok',
  'ready for approval': 'ok',
  failed: 'bad',
  unreadable: 'bad',
  diverged: 'bad',
  reverted: 'bad',
  running: 'attention',
  waiting: 'attention',
  blocked: 'attention',
  stale: 'attention',
  stalled: 'attention',
  behind: 'attention',
  recorded: 'attention',
  interrupted: 'attention',
  'not serving': 'attention',
}

/** A state in the service's own word. One it did not observe is hollow. */
function Reported({ state, tone }: { state: string; tone?: Tone }) {
  const found = tone ?? TONES[state]
  const word = state.replaceAll('_', ' ')
  return (
    <State tone={found ?? 'quiet'} hollow={!found}>
      {word.charAt(0).toUpperCase() + word.slice(1)}
    </State>
  )
}

/**
 * A moment on this person's clock. The service gives a day alone when that is
 * all that was recorded; that, and anything that is no date, stays as written.
 */
function when(at: string | null | undefined) {
  if (!at) return '—'
  const ms = at.length > 10 ? Date.parse(at) : NaN
  return Number.isNaN(ms) ? at : clock(ms)
}

function Commit({
  repository,
  revision,
  missing = 'Unknown',
}: {
  repository: string
  revision: string | null | undefined
  missing?: string
}) {
  if (!revision) return <span className="text-ink-muted">{missing}</span>
  return (
    <a
      href={`https://github.com/${repository}/commit/${revision}`}
      title={revision}
      className={cn(link, 'font-mono text-xs')}
    >
      {revision.slice(0, 12)}
    </a>
  )
}

function Table({
  heads,
  children,
}: {
  heads: Array<string>
  children: ReactNode
}) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-sm">
        <thead>
          <tr className="border-b border-separator">
            {heads.map((head) => (
              <th
                key={head}
                scope="col"
                className={head === 'Took' ? cn(th, num) : th}
              >
                {head}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-separator/60">{children}</tbody>
      </table>
    </div>
  )
}

export function ReleasesPage() {
  const { data, error, isFetching, refetch } = useReleaseStatus()
  return (
    <SettingsPage
      title="Releases"
      description="What runs where, what is being built, and what each release still needs. The release service on the build host reports all of it; nothing here changes a release."
      action={
        <Freshness
          readAtMs={data && Date.parse(data.generated_at)}
          reading={isFetching}
          everySeconds={RELEASES_REFRESH_MS / 1_000}
          paused={isRefused(error)}
          onRead={() => void refetch()}
        />
      }
    >
      {error && (
        <Failure
          error={error}
          readAt={data?.generated_at}
          onRetry={() => void refetch()}
        />
      )}
      {data ? (
        <>
          {data.policy.basis !== 'main' && (
            <Notice title="These gates follow an unreviewed policy">
              The policy is {data.policy.basis}.
            </Notice>
          )}
          <Environments environments={data.environments} />
          <Holds holds={data.holds} />
          <Builds builds={data.builds} />
          {data.releases.length === 0 ? (
            <SettingsSection title="Releases">
              <SettingsBox>
                <EmptyRow>No release has been recorded.</EmptyRow>
              </SettingsBox>
            </SettingsSection>
          ) : (
            data.releases.map((release) =>
              'gates' in release ? (
                <ReleaseSection key={release.id} release={release} />
              ) : (
                <Unreadable key={release.id} release={release} />
              ),
            )
          )}
          <Main main={data.main} />
        </>
      ) : (
        !error && (
          <p className="text-sm text-ink-muted">Reading the release service…</p>
        )
      )}
    </SettingsPage>
  )
}

/** Who did not answer, where that is known, and from when the release service's words on the page are. */
const silence = (error: unknown, readAt: string | undefined) =>
  `${
    hasStatus(error, 503)
      ? 'Theorem did not answer'
      : hasStatus(error, 502)
        ? 'The release service did not answer'
        : 'The release status could not be read'
  }${readAt ? `; this is what the release service said at ${when(readAt)}` : ''}`

function Failure({
  error,
  readAt,
  onRetry,
}: {
  error: unknown
  readAt: string | undefined
  onRetry: () => void
}) {
  if (isSignedOut(error))
    return (
      <Notice
        title="Sign in to see releases"
        action={
          <a href={signInHref()} className={buttonVariants({ size: 'sm' })}>
            Sign in
          </a>
        }
      />
    )
  return (
    <Notice
      title={
        hasStatus(error, 404)
          ? 'No release status here'
          : silence(error, readAt)
      }
      action={
        <Button variant="outline" size="sm" onClick={onRetry}>
          Try again
        </Button>
      }
    >
      {describeError(error)}
    </Notice>
  )
}

function Environments({
  environments,
}: {
  environments: ReleaseStatus['environments']
}) {
  return (
    <SettingsSection
      title="Environments"
      description="A preview or integration is asked what it serves. Production is what an operator last recorded or a promotion observed."
    >
      <SettingsBox>
        <Table
          heads={['Environment', 'State', 'Theorem', 'Theorem UI', 'Note']}
        >
          {Object.values(environments).map((item) => (
            <Environment key={item.name} item={item} />
          ))}
        </Table>
      </SettingsBox>
    </SettingsSection>
  )
}

function Environment({ item }: { item: ReleaseEnvironment }) {
  const cell = cn(td, 'py-1.5 align-baseline')
  const title = TITLES[item.name] ?? item.name
  return (
    <tr>
      <td className={cell}>
        {item.url ? (
          <a href={item.url} className={link}>
            {title}
          </a>
        ) : (
          title
        )}
      </td>
      <td className={cell}>
        <Reported
          state={item.state}
          tone={item.state === 'running' ? 'ok' : undefined}
        />
      </td>
      {REPOSITORIES.map((repository) => (
        <td key={repository} className={cell}>
          <Commit
            repository={repository}
            revision={item.deployed?.source[repository]}
            missing={item.state === 'not_deployed' ? 'None' : undefined}
          />
        </td>
      ))}
      <td className={cn(prose, 'min-w-80 text-ink-muted')}>
        {item.message}
        <Identity item={item} />
      </td>
    </tr>
  )
}

/** Exactly what serves there, and who said so when. */
function Identity({ item }: { item: ReleaseEnvironment }) {
  const { deployed, observed_at: asked } = item
  if (!deployed) return asked ? <p>Asked {when(asked)}</p> : null
  const parts = Object.entries({
    release: deployed.release,
    ...deployed.identity,
  }).filter((part): part is [string, string] => typeof part[1] === 'string')
  return (
    <>
      {parts.length > 0 && (
        <dl className="flex flex-wrap gap-x-3">
          {parts.map(([name, value]) => (
            <div key={name} className="flex items-baseline gap-1.5">
              <dt>{name.replaceAll('_', ' ')}</dt>
              <dd title={value} className="font-mono text-xs text-ink">
                {value.length > 16 ? `${value.slice(0, 12)}…` : value}
              </dd>
            </div>
          ))}
        </dl>
      )}
      {asked ? (
        <p>Asked {when(asked)}</p>
      ) : (
        deployed.by && (
          <p>
            {item.state === 'observed' ? 'Observed' : 'Recorded'} by{' '}
            {deployed.by}, {when(deployed.at)}
          </p>
        )
      )}
    </>
  )
}

function Holds({ holds }: { holds: ReleaseStatus['holds'] }) {
  if (holds.length === 0) return null
  return (
    <SettingsSection
      title="Holds"
      description="A hold keeps every release out of an environment until an approver signs it off."
      action={<Count>{holds.length}</Count>}
    >
      <SettingsBox>
        {holds.map((hold) => (
          <Row key={hold.id} label={hold.id}>
            {hold.reason}
            <span className="text-ink-muted">
              {' '}
              · {hold.environments.join(', ')} · since {when(hold.at)}
            </span>
          </Row>
        ))}
      </SettingsBox>
    </SettingsSection>
  )
}

function Builds({ builds }: { builds: ReleaseStatus['builds'] }) {
  const { waiting, items } = builds
  return (
    <SettingsSection
      title="Builds"
      description="Only parts whose inputs changed are built. A new request waits as the next build and leaves the running one alone."
    >
      <SettingsBox>
        {waiting && (
          <Row label="Next">
            <Reported state={waiting.stalled ? 'stalled' : 'waiting'} />{' '}
            <Pair source={waiting.source} />
          </Row>
        )}
        {items.length === 0 && !waiting ? (
          <EmptyRow>Nothing has been built.</EmptyRow>
        ) : (
          items.slice(0, 5).map((build, at) => (
            // The newest build is open, so a run in progress needs no click.
            <Build key={build.id} build={build} open={at === 0} />
          ))
        )}
      </SettingsBox>
    </SettingsSection>
  )
}

const Pair = ({ source }: { source: Record<string, string> }) => (
  <span className="text-ink-muted">
    Theorem <Commit repository={ENGINE} revision={source[ENGINE]} />, UI{' '}
    <Commit repository={UI} revision={source[UI]} />
  </span>
)

function Build({ build, open }: { build: ReleaseBuild; open: boolean }) {
  const reused = Object.keys(build.reused).sort()
  return (
    <details open={open} className="px-3 py-2 text-sm">
      <summary className="cursor-pointer rounded-sm outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus">
        <span className="font-mono text-xs">{build.id}</span>{' '}
        <Reported state={build.state} />
        <span className="text-ink-muted"> · {when(build.at)}</span>
      </summary>
      <p className="mt-1">
        <Pair source={build.source} />
        <span className="text-ink-muted">
          {build.by && `, asked for by ${build.by}`}
          {build.release && `, release ${build.release}`}
          {reused.length > 0 && `. Reused: ${reused.join(', ')}`}
        </span>
      </p>
      {build.message && <p className="mt-1">{build.message}</p>}
      <Steps steps={build.steps} />
    </details>
  )
}

function Steps({ steps }: { steps: ReleaseSteps }) {
  return (
    <Table heads={['Step', 'State', 'Took', 'Note']}>
      {Object.entries(steps).map(([name, step]) => (
        <tr key={name}>
          <td className={cn(td, 'font-mono text-xs')}>{name}</td>
          <td className={td}>
            <Reported state={step.state} />
          </td>
          <td className={cn(td, num)}>
            {formatSpan(step.seconds == null ? null : step.seconds * 1_000)}
          </td>
          <td className={cn(prose, 'text-ink-muted')}>
            {step.message ?? (step.reused ? 'From an earlier run' : '')}
          </td>
        </tr>
      ))}
    </Table>
  )
}

/** The checks run on a release itself: what runs now, or how the last run ended. */
function Checks({ release }: { release: Release }) {
  const { steps, progress } = release
  const states = Object.values(steps)
  if (states.length === 0) return null
  const count = (wanted: string) =>
    states.filter(({ state }) => state === wanted).length
  const failed = count('failed')
  const stopped = count('interrupted')
  const blocked = count('blocked')
  return (
    <details open={progress.running} className="px-3 py-2 text-sm">
      <summary className="cursor-pointer rounded-sm outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus">
        Checks run on this release:{' '}
        {progress.running
          ? `running ${progress.active.join(', ') || 'now'}`
          : [
              `${states.length - blocked} run`,
              failed > 0 && `${failed} failed`,
              stopped > 0 && `${stopped} interrupted`,
              blocked > 0 && `${blocked} blocked`,
            ]
              .filter(Boolean)
              .join(', ')}
        <span className="text-ink-muted">
          {' '}
          · last update {when(release.updated_at)}
        </span>
      </summary>
      <Steps steps={steps} />
    </details>
  )
}

function Unreadable({ release }: { release: UnreadableRelease }) {
  return (
    <SettingsSection title={`Release ${release.id}`}>
      <Notice title="This release cannot be read">{release.message}</Notice>
    </SettingsSection>
  )
}

function ReleaseSection({ release }: { release: Release }) {
  const { run } = release.origin
  return (
    <SettingsSection
      title={`Release ${release.id}`}
      description={
        run
          ? `Unapproved import of run ${run.id}, which ended in ${run.conclusion ?? 'an unrecorded result'}. Added ${when(release.created_at)}.`
          : `Built here ${when(release.created_at)}.`
      }
      action={
        <span className="text-sm">
          <Reported state={release.state} />
        </span>
      }
    >
      <SettingsBox>
        {release.previews.map((preview) => (
          <Row key={preview.name} label="Preview">
            <a href={preview.url} className={link}>
              Open the preview
            </a>
            <span className="text-ink-muted">
              {' '}
              · sign in as {preview.sign_in} · closes {when(preview.expires_at)}
            </span>
            <p className="mt-0.5 text-ink-muted">
              From another computer, first run{' '}
              <code className="font-mono text-xs break-all">
                {preview.tunnel}
              </code>
            </p>
          </Row>
        ))}
        {REPOSITORIES.flatMap((repository) => {
          const source = release.source[repository]
          return source
            ? [
                <Row key={repository} label={repository.split('/')[1]}>
                  <Commit repository={repository} revision={source.revision} />{' '}
                  {source.subject}
                  <span className="text-ink-muted">
                    {' '}
                    ·{' '}
                    {source.main.state === 'behind' ? (
                      `main is ${source.main.behind} ahead`
                    ) : source.main.state === 'current' ? (
                      'current main'
                    ) : (
                      <Reported state={source.main.state} />
                    )}
                  </span>
                </Row>,
              ]
            : []
        })}
        <Checks release={release} />
        {Object.entries(release.gates).map(([environment, gates]) => (
          <Gates key={environment} environment={environment} gates={gates} />
        ))}
        {Object.entries(release.links).map(([repository, links]) => (
          <Links key={repository} repository={repository} links={links} />
        ))}
      </SettingsBox>
    </SettingsSection>
  )
}

function Gates({
  environment,
  gates,
}: {
  environment: string
  gates: Release['gates'][string]
}) {
  // What is still open comes first.
  const items = [...gates.items].sort(
    (a, b) => Number(a.state === 'passed') - Number(b.state === 'passed'),
  )
  return (
    <details className="px-3 py-2 text-sm">
      <summary className="cursor-pointer rounded-sm outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus">
        {TITLES[environment] ?? environment}:{' '}
        <span className="tabular-nums">
          {gates.passed} of {gates.total}
        </span>{' '}
        gates passed
      </summary>
      <Table heads={['Gate', 'State', 'Summary', 'When']}>
        {items.map((gate) => (
          <tr key={gate.id}>
            <td className={cn(td, 'font-mono text-xs')}>{gate.id}</td>
            <td className={td}>
              <Reported state={gate.state} />
            </td>
            <td className={prose}>{gate.summary}</td>
            <td className={cn(td, 'text-ink-muted tabular-nums')}>
              {when(gate.at)}
            </td>
          </tr>
        ))}
      </Table>
    </details>
  )
}

function Links({
  repository,
  links,
}: {
  repository: string
  links: Release['links'][string]
}) {
  const given = [
    ...links.previews.map((to) => ['Preview', to] as const),
    ...links.pulls.map((to) => ['Pull request', to] as const),
    ...links.sessions.map((to) => ['Session', to] as const),
  ]
  const { count, basis, items } = links.merged
  return (
    <details className="px-3 py-2 text-sm">
      <summary className="cursor-pointer rounded-sm outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus">
        {repository.split('/')[1]}:{' '}
        {count == null
          ? basis
          : `${count} pull ${count === 1 ? 'request' : 'requests'}. ${basis}`}
        {given.length > 0 && ` · ${given.length} linked`}
      </summary>
      <ul className="mt-1 flex flex-col gap-0.5">
        {given.map(([kind, to]) => (
          <li key={kind + to}>
            {kind}:{' '}
            {isWebLink(to) ? (
              <a href={to} className={link}>
                {to}
              </a>
            ) : (
              to
            )}
          </li>
        ))}
        {items.map((pull) => (
          <li key={pull.number}>
            <a href={pull.url} className={link}>
              #{pull.number}
            </a>{' '}
            {pull.title}
          </li>
        ))}
        {count != null && count > items.length && (
          <li className="text-ink-muted">Showing the first {items.length}.</li>
        )}
      </ul>
    </details>
  )
}

function Main({ main }: { main: ReleaseStatus['main'] }) {
  return (
    <SettingsSection
      title="Main"
      description="The newest reviewed commit in each repository, as last fetched."
    >
      <SettingsBox>
        {Object.entries(main).map(([repository, tip]) => (
          <Row key={repository} label={repository.split('/')[1]}>
            <Commit repository={repository} revision={tip.revision} />{' '}
            {tip.subject ?? tip.message}
            {tip.fetched_at && (
              <span className="text-ink-muted">
                {' '}
                · fetched {when(tip.fetched_at)}
              </span>
            )}
          </Row>
        ))}
      </SettingsBox>
    </SettingsSection>
  )
}

/** Observe's way in. Nothing at all where there is no release service, or it is not this person's to read. */
export function ReleasesSummary() {
  const { data, error } = useReleaseStatus()
  // Only a 502 comes after Theorem said this person may read it.
  if (!data && !hasStatus(error, 502)) return null
  return (
    <SettingsSection
      title="Releases"
      action={
        <Link to="/settings/observe/releases" className={cn(link, 'text-sm')}>
          All releases
        </Link>
      }
    >
      <SettingsBox>
        {error && <EmptyRow>{silence(error, data?.generated_at)}</EmptyRow>}
        {Object.values(data?.environments ?? {}).map((item) => (
          <Row key={item.name} label={TITLES[item.name] ?? item.name}>
            <Reported
              state={item.state}
              tone={item.state === 'running' ? 'ok' : undefined}
            />
            {item.deployed && (
              <>
                {' '}
                <Pair source={item.deployed.source} />
              </>
            )}
          </Row>
        ))}
      </SettingsBox>
    </SettingsSection>
  )
}
