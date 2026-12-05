// SOURCING: none — thin mapping from the wire's scm effects to ./scm (the owner): one owner call per effect, the owner's answer reshaped to the wire's payload and nothing else
import { refusal, reply } from '../port'
import type { Of, OwnerPort } from '../port'
import type { CompletionPayload, ScmChange } from '../wire'
import type {
  ChangeEntry,
  ConflictSides,
  IndexReview,
  Scm,
  ScmStatusResult,
  Stated,
} from './scm'

/** `{type:'scmState'}` when the host reported the repository's state, else nothing to carry. */
const stateOnly = (value: Stated) =>
  value.state ? { value: { type: 'scmState', ...value.state } as const } : {}

/**
 * The owner groups a path by where it changed; the wire lists one row per path. A path changed on
 * both sides is one row with both letters, and a row the host sent without letters keeps both empty.
 */
function changesOf(status: ScmStatusResult): ScmChange[] {
  const rows = new Map<string, ScmChange>()
  const add = (entry: ChangeEntry, conflict: boolean) => {
    if (rows.has(entry.path)) return
    rows.set(entry.path, {
      path: entry.path,
      index: entry.index,
      worktree: entry.worktree,
      ...(entry.originalPath ? { originalPath: entry.originalPath } : {}),
      conflict,
    })
  }
  for (const entry of status.conflicted) add(entry, true)
  for (const entry of status.staged) add(entry, false)
  for (const entry of status.unstaged) add(entry, false)
  for (const entry of status.untracked) add(entry, false)
  for (const { path } of status.unclassified)
    if (!rows.has(path))
      rows.set(path, { path, index: '', worktree: '', conflict: false })
  return [...rows.values()]
}

/**
 * The wire's commit and resolve effects carry no expected state, and the host takes none, so this
 * port keeps what it last showed: the staged side from the latest status read, and each conflict's
 * sides from the latest conflict read. A commit or resolve is sent only against that (the owner
 * reads again and refuses when it moved); with nothing shown it is refused, not sent blind.
 */
export function createScmPort(scm: Scm): OwnerPort<Of<'scm'>> {
  let reviewed: IndexReview | undefined
  const seen = new Map<string, ConflictSides>()
  const seenPatchHashes = new Map<string, string>()

  /** The staged side as it stands now, after a change this port just made. */
  async function review(
    requestId: string,
    status?: ScmStatusResult,
  ): Promise<IndexReview | undefined> {
    const done = await scm.review({ requestId: `${requestId}.index`, status })
    return done.outcome === 'accepted' ? done.value : undefined
  }

  /** After an own write: the index may have moved, so what was reviewed no longer stands. */
  async function afterWrite(
    requestId: string,
    outcome: string,
    restage = false,
  ): Promise<void> {
    reviewed = undefined
    if (restage && outcome === 'accepted') {
      // The person asked for this staging; what is staged now is what they will commit.
      const read = await scm.status({ requestId: `${requestId}.status` })
      if (read.outcome === 'accepted') {
        reviewed = await review(requestId, read.value)
      }
    }
  }

  return {
    async perform(effect, requestId) {
      switch (effect.kind) {
        case 'scmStatus': {
          const done = await scm.status({ requestId })
          reviewed =
            done.outcome === 'accepted'
              ? await review(requestId, done.value)
              : undefined
          return reply(done, (status) => ({
            value: {
              type: 'scm',
              branch: status.branch,
              head: status.head === '' ? null : status.head,
              changes: changesOf(status),
              ...(status.state ? { state: status.state } : {}),
            },
          }))
        }
        case 'scmDiff': {
          const done = await scm.diff({ requestId, ...effect.payload })
          if (
            done.outcome === 'accepted' &&
            !effect.payload.staged &&
            effect.payload.path &&
            done.value.patchSha256
          ) {
            seenPatchHashes.set(effect.payload.path, done.value.patchSha256)
          }
          return reply(done, (diff) => ({
            value: { type: 'scmDiff', ...diff },
          }))
        }
        case 'scmShow':
          return reply(
            await scm.show({ requestId, ...effect.payload }),
            (shown) => ({ value: { type: 'scmShow', ...shown } }),
          )
        case 'scmStage': {
          const done = await scm.stage({
            requestId,
            paths: effect.payload.paths,
          })
          await afterWrite(requestId, done.outcome, true)
          return reply(done, stateOnly)
        }
        case 'scmUnstage': {
          const done = await scm.unstage({
            requestId,
            paths: effect.payload.paths,
          })
          await afterWrite(requestId, done.outcome, true)
          return reply(done, stateOnly)
        }
        case 'scmDiscard': {
          const expectedPatchSha256 = seenPatchHashes.get(effect.payload.path)
          const done = await scm.discard({
            requestId,
            path: effect.payload.path,
            ...(expectedPatchSha256 !== undefined
              ? { expectedPatchSha256 }
              : {}),
          })
          seenPatchHashes.delete(effect.payload.path)
          await afterWrite(requestId, done.outcome)
          return reply(done, ({ path, restoreId, state }) => ({
            value: {
              type: 'scmDiscarded',
              path,
              restoreId,
              ...(state ? { state } : {}),
            },
          }))
        }
        case 'scmRestore': {
          const done = await scm.restore({
            requestId,
            restoreId: effect.payload.restoreId,
          })
          await afterWrite(requestId, done.outcome)
          return reply(done, stateOnly)
        }
        case 'scmCommit':
        case 'scmAmend': {
          if (!reviewed && effect.payload.message.trim() !== '') {
            return refusal(
              'not_reviewed',
              'The staged changes have not been read since the last change. Nothing was committed: refresh, review them, then commit',
            )
          }
          const done = await scm.commit({
            requestId,
            message: effect.payload.message,
            reviewed,
            ...(effect.kind === 'scmAmend' ? { amend: true } : {}),
          })
          // Accepted, uncertain or refused as moved: the review no longer stands.
          await afterWrite(requestId, done.outcome)
          return reply(done, stateOnly)
        }
        case 'scmBranches':
          return reply(await scm.branches({ requestId }), (branches) => ({
            value: {
              type: 'scmBranches',
              branches: branches.map(({ upstream, ...branch }) => ({
                ...branch,
                ...(upstream ? { upstream } : {}),
              })),
            },
          }))
        case 'scmDiffCommit':
          return reply(
            await scm.diffCommit({ requestId, ...effect.payload }),
            (diff) => ({ value: { type: 'scmDiff', ...diff } }),
          )
        case 'scmShowRevision':
          return reply(
            await scm.show({
              requestId,
              path: effect.payload.path,
              reference: effect.payload.revision,
            }),
            (shown) => ({ value: { type: 'scmShow', ...shown } }),
          )
        case 'scmBranch': {
          const { name, create } = effect.payload
          const done = await (create ? scm.createBranch : scm.switchBranch)({
            requestId,
            name,
          })
          await afterWrite(requestId, done.outcome)
          return reply(done, stateOnly)
        }
        case 'scmFetch':
          return reply(
            await scm.fetch({ requestId, ...effect.payload }),
            stateOnly,
          )
        case 'scmPush':
          // Sent once. A transport error after dispatch comes back `uncertain`: the remote may have
          // taken the update, so nothing here resends it.
          return reply(
            await scm.push({ requestId, ...effect.payload }),
            stateOnly,
          )
        case 'scmMerge': {
          const done = await scm.merge({
            requestId,
            branch: effect.payload.branch,
          })
          await afterWrite(requestId, done.outcome)
          return reply(done, ({ merged, conflicts, state }) => ({
            value: {
              type: 'scmMerged',
              merged,
              ...(conflicts.length > 0 ? { conflicts } : {}),
              ...(state ? { state } : {}),
            },
          }))
        }
        case 'scmBlame':
          return reply(
            await scm.blame({ requestId, path: effect.payload.path }),
            ({ path, hunks, state }): { value: CompletionPayload } => ({
              value: {
                type: 'scmBlame',
                path,
                hunks: hunks.map((hunk) => ({
                  author: hunk.author,
                  commit: hunk.commit,
                  startLine: hunk.start_line,
                  lineCount: hunk.line_count,
                  summary: hunk.summary,
                  timestamp: String(hunk.timestamp),
                })),
                ...(state ? { state } : {}),
              },
            }),
          )
        case 'scmConflict': {
          const done = await scm.conflict({
            requestId,
            path: effect.payload.path,
          })
          if (done.outcome === 'accepted') {
            const { state, ...sides } = done.value
            void state
            if (sides.conflict) seen.set(sides.path, sides)
            else seen.delete(sides.path)
          }
          return reply(done, ({ state, ...sides }) => {
            void state
            return { value: { type: 'scmConflict', ...sides } as const }
          })
        }
        case 'scmResolve': {
          const { path } = effect.payload
          const sidesShown = seen.get(path)
          if (!sidesShown) {
            return refusal(
              'conflict_not_shown',
              `The sides of ${path} have not been read. Nothing was resolved: open the conflict first`,
            )
          }
          const done = await scm.resolve({
            requestId,
            ...effect.payload,
            shown: sidesShown,
          })
          // What was shown is spent: after any answer the next resolve needs a fresh read of the sides.
          seen.delete(path)
          await afterWrite(requestId, done.outcome)
          return reply(done, stateOnly)
        }
        case 'scmLog':
          return reply(
            await scm.log({ requestId, ...effect.payload }),
            ({ commits, state }) => ({
              value: {
                type: 'scmLog',
                commits,
                ...(state ? { state } : {}),
              },
            }),
          )
      }
    },
  }
}
