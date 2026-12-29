// SOURCING: src/stories/fake-theorem's route map, answered from the committed fixtures (the artifact host and notebook outputs from fixtures/notebook-parts). Reviews keep their state in memory so the pane's draft and submit can be scripted; so do project context and its Library (fixtures/project-context).
import type { Theorem } from '@/lib/theorem/client'
import { applyPlacement } from '@/lib/theorem/organization'
import type { PlacementChange } from '@/lib/theorem/organization'
import type { LibraryItem } from '@/lib/theorem/project-context'
import type { Review, ReviewResponse } from '@/lib/theorem/reviews'
import {
  STUDIO_CAPABILITY_GRAPH,
  STUDIO_MEDIA_ASSETS,
  STUDIO_MIXED_ARTIFACT,
} from './fixtures/programmable-studio'
import type { MixedArtifactWire } from '@/lib/tracker/api'
import type { FakeRoutes } from './fake-theorem'
import {
  canvasSpaceFixture,
  documentFixtures,
  documentSnapshot,
  nestedSpaceFixture,
  uploadFixtures,
} from './fixtures/notes'
import {
  NOTEBOOK_DOCUMENTS,
  artifactHost,
  notebookDocument,
  outputsAnswer,
} from './fixtures/notebook-parts'
import { CABINET_ARTIFACTS, CABINET_DESCRIPTIONS, cabinetMessages, cabinetRevision } from './fixtures/cabinet'
import GRAY_SCOTT from './fixtures/gray-scott.html?raw'
import { GRAY_SCOTT_KIT } from './fixtures/gray-scott-kit'
import { GRADIENT_DESCENT_KIT } from './fixtures/gradient-descent-kit'
import { KIT_CONTROLS, kitControlApp } from './fixtures/kit-controls'
import { FRAME_COUNTER } from './fixtures/frame-counter'
import { GRAY_SCOTT_DIRECTIONS, grayScottDirection } from './fixtures/gray-scott-study'
import { organizationFixture } from './fixtures/organization'
import { projectContextRoutes, uploadedItem } from './fixtures/project-context'
import { responseStylesRoutes } from './fixtures/response-styles'
import { reviewFixture, reviewShots } from './fixtures/review'
import { RUNTIME_APP_DOCUMENT, runtimeAppDocument } from './fixtures/runtime-app'
import { sessionGraphRoutes } from './fixtures/session-graph'
import { message, threadMessages } from './fixtures/thread'
import { terminalReadabilityHistory } from './fixtures/terminal-readability'
import { POPULATED_ROSTER, POPULATED_SKILLS, populatedMessages } from './fixtures/populated'
import {
  POINTING_DELEGATION,
  POINTING_PATCH,
  POINTING_RUN,
  pointingDelegation,
} from './fixtures/pointing'
import {
  STREAMED_SPEC_REPLY_STEPS,
  calmOrganizationFixture,
  readingThreadMessages,
} from './fixtures/reading-reference'

const BASE = '/api/chat/v1'

const writtenMarkdown = async (request: Request) =>
  ((await request.json()) as { body: { markdownProjection: string } }).body
    .markdownProjection

export type StoryRouteOptions = {
  reviewless?: boolean
  runtimeApp?: boolean
  projectInventory?: boolean
  terminalReadability?: boolean
  /** The open thread carries a long reply, and the composer's Connectors section has connections to list. */
  populated?: boolean
  /** Clears unrelated background run/review/error noise and exposes the calm reading reference threads. */
  calmOrganization?: boolean
}

export function storyRoutes(now: number, options: StoryRouteOptions = {}): FakeRoutes {
  const organization = options.calmOrganization
    ? calmOrganizationFixture(now)
    : organizationFixture(now)
  const sentMessages = new Map<string, Theorem.Message[]>()
  const threadRevisions = new Map<string, number>()
  const activeRuns = new Map<
    string,
    { threadId: string; assistantMessageId: string; cancelled: boolean }
  >()
  let runCounter = 0
  let review: Review = reviewFixture(now)
  let mixedArtifact: MixedArtifactWire = structuredClone(STUDIO_MIXED_ARTIFACT)
  const projects = organization.projects.map((project) => ({
    schema: 'theorem.chat.project.v1',
    projectId: project.projectId,
    tenantId: 'story',
    title: project.title,
    instructions: '',
    status: 'regular',
    revision: 1,
    createdAtMs: now,
    updatedAtMs: now,
  }))
  // The branch a scripted story opens in a thread stays selected for its life.
  const selected = new Map<string, string>()
  const threadOf = (threadId: string) => {
    const entry = organization.threads.find((t) => t.threadId === threadId)
    return {
      schema: 'theorem.chat.thread.v1',
      threadId,
      tenantId: 'story',
      projectId: entry?.homeProjectId ?? 'project-theorem',
      title: entry?.title ?? 'Thread',
      status: 'regular',
      selectedBranchId: selected.get(threadId) ?? 'branch-main',
      revision: threadRevisions.get(threadId) ?? 1,
      createdAtMs: now,
      updatedAtMs: now,
    }
  }
  const branch = (threadId: string) => ({
    schema: 'theorem.chat.branch.v1',
    branchId: 'branch-main',
    tenantId: 'story',
    threadId,
    createdAtMs: now,
  })
  // One thread carries a fork, so the sidebar shows a branch under its thread.
  const branchesOf = (threadId: string) =>
    threadId === 'thread-graph-memory'
      ? [branch(threadId), { ...branch(threadId), branchId: 'branch-fork', parentBranchId: 'branch-main' }]
      : [branch(threadId)]
  const rootSpace = canvasSpaceFixture('project-theorem')
  const nestedSpace = nestedSpaceFixture(rootSpace.space.id)
  const spaces = new Map([
    [rootSpace.space.id, rootSpace],
    [nestedSpace.space.id, nestedSpace],
  ])
  // Notes and uploads a scripted story writes stay readable for its life.
  // An App document holds its page as its body, as createAppDocument writes it.
  const notes = new Map([
    ...Object.entries(documentFixtures),
    ['doc_gray_scott', GRAY_SCOTT],
    ['doc_gray_scott_kit', GRAY_SCOTT_KIT],
    ['doc_gradient_descent', GRADIENT_DESCENT_KIT],
    ...KIT_CONTROLS.map((control) => [`doc_kit_${control}`, kitControlApp(control)] as const),
    ['doc_kit_frame_counter', FRAME_COUNTER],
    ...GRAY_SCOTT_DIRECTIONS.map((d) => [`doc_gray_scott_${d}`, grayScottDirection(d)] as const),
  ])
  const uploads = new Map<string, Response>()
  // What goes up is in the Library a project picks its documents from.
  const added: LibraryItem[] = []
  // One snapshot per document and current text: the document read and the
  // editor's bootstrap must name the same canonical bytes and revision. Keyed
  // by id so an edit replaces its entry instead of growing the story's cache.
  const snapshots = new Map<
    string,
    { markdown: string; snapshot: ReturnType<typeof documentSnapshot> }
  >()
  const snapshot = (documentId: string) => {
    const markdown = notes.get(documentId)
    if (markdown === undefined) return undefined
    const cached = snapshots.get(documentId)
    if (cached?.markdown === markdown) return cached.snapshot
    const pending = documentSnapshot(
      documentId,
      markdown,
      now,
      documentId.startsWith('doc_gray_scott')
        ? { documentKind: 'theorem.app', title: 'Gray-Scott Reaction-Diffusion' }
        : documentId === 'doc_gradient_descent'
          ? { documentKind: 'theorem.app', title: 'Why gradient descent zig-zags' }
          : documentId.startsWith('doc_kit_')
          ? { documentKind: 'theorem.app', title: documentId.slice('doc_kit_'.length) }
          : undefined,
    )
    snapshots.set(documentId, { markdown, snapshot: pending })
    return pending
  }
  // One read path for a document, so the editor's snapshot sees the same
  // runtime-app and notebook answers as the document read.
  const readDocument = async (documentId: string) => {
    if (options.runtimeApp && documentId === RUNTIME_APP_DOCUMENT)
      return runtimeAppDocument()
    // A notebook's saved document is the head a hosted view reads (D7).
    const notebook = NOTEBOOK_DOCUMENTS[documentId]
    if (notebook) return notebookDocument(documentId, notebook.notebook)
    return (await snapshot(documentId)) ?? missing()
  }
  const missing = () => new Response(null, { status: 404 })
  const bump = (next: Partial<Review>) => {
    review = { ...review, ...next, revision: review.revision + 1 }
    return review
  }
  const sessionGraph = sessionGraphRoutes(now)
  return {
    ...(options.projectInventory
      ? {
          [`GET ${BASE}/project-runs`]: (_, request) => {
            const thread = {
              projectId: 'project-theorem',
              threadId: 'thread-python-sdk',
            }
            const projectId = new URL(request.url).searchParams.get('projectId')
            return {
              schema: 'theorem-project-runs/1',
              scope: { projectId, kind: 'project_runs' },
              runs: [
                {
                  ...thread,
                  runId: 'run-sdk',
                  parentRunId: null,
                  label: 'Python SDK',
                  status: 'agent_acting',
                },
                {
                  ...thread,
                  runId: 'run-sdk-review',
                  parentRunId: 'run-sdk',
                  label: 'Review SDK compatibility',
                  status: 'agent_acting',
                },
                {
                  ...thread,
                  runId: 'run-sdk-earlier',
                  parentRunId: null,
                  label: 'Draft Python client',
                  status: 'closed',
                },
              ],
              complete: true,
              nextCursor: null,
            }
          },
          'GET /api/environment/v1/workspaces/project-theorem/terminals': () => ({
            adoption: { state: 'settled' },
            sessions: [
              {
                session: 'fixture-terminal',
                name: 'Claude Code terminal',
                backend: 'herdr',
                state: 'running',
                agent_input: 'human',
              },
            ],
          }),
        }
      : {}),
    ...responseStylesRoutes({
      now: () => now,
      threadProjects: Object.fromEntries(
        organization.threads.map((thread) => [thread.threadId, thread.homeProjectId]),
      ),
      selection: { account: 'theorem.style.concise' },
      // Formal's shipped text moved after the settings story's edit of it.
      updatesAvailable: ['theorem.style.formal'],
    }),
    ...sessionGraph,
    // Link-preview metadata for the response stories' fixture sources: the
    // first resolves (a full preview), the second fails (the Sources row).
    'GET /api/link-preview/v1/*': (_params, request) => {
      const url = new URL(request.url).searchParams.get('url') ?? ''
      // Match the fixture's host exactly: a substring of the whole URL would
      // also match that host anywhere in the path or query.
      const host = URL.canParse(url) ? new URL(url).hostname : ''
      if (host === 'notes.example.com')
        return {
          href: url,
          title: 'Retrieval latency notes',
          description: 'Weekly p50 measurements for the Search and Read paths.',
          siteName: 'Example Notes',
        }
      if (host === 'docs.example.com')
        return {
          href: url,
          title: 'Tile module layout',
          description: 'Where the published tile helpers live in the package.',
          siteName: 'Example Docs',
        }
      if (host === 'opencanvas.example.com')
        return {
          href: url,
          title: 'Open Canvas — Collaborative AI Workspace',
          description:
            'Build, edit, and inspect documents and code beside a live conversation.',
          siteName: 'Open Canvas',
          media: {
            image: {
              url: '/api/link-preview/v1/media?token=story_hero_canvas_01',
              kind: 'card',
              status: 'ready',
              width: 768,
              height: 432,
            },
            favicon: {
              url: '/api/link-preview/v1/media?token=story_icon_canvas_01',
              kind: 'favicon',
              status: 'ready',
              width: 32,
              height: 32,
            },
          },
        }
      if (host === 'specs.example.com')
        return {
          href: url,
          title: 'Theorem Semantic Preview Specification',
          description:
            'Full LinkPreview card anatomy, bounded collection layout, and media privacy.',
          siteName: 'Theorem Specs',
          media: {
            image: {
              url: '/api/link-preview/v1/media?token=story_hero_spec_02',
              kind: 'card',
              status: 'ready',
              width: 768,
              height: 432,
            },
            favicon: {
              url: '/api/link-preview/v1/media?token=story_icon_spec_02',
              kind: 'favicon',
              status: 'ready',
              width: 32,
              height: 32,
            },
          },
        }
      if (host === 'textonly.example.com')
        return {
          href: url,
          title: 'Text-Only Research Note',
          description:
            'Deliberate text-only fallback card when no approved thumbnail exists.',
          siteName: 'Research Notes',
        }
      if (host === 'untrusted-publisher.example')
        return {
          href: url,
          title: 'Untrusted Publisher Media Control',
          description:
            'Carries only an unapproved external publisher image URL that must stay blocked.',
          siteName: 'Untrusted Publisher',
          image: 'https://untrusted-publisher.example/tracker-hero.png',
          favicon: 'https://untrusted-publisher.example/tracker-icon.ico',
        }
      if (host === 'intl.example.com')
        return {
          href: url,
          title:
            '🧬 原文 · العربية — Multilingual Source Card Typography & Reflow Calibration',
          description:
            'Verifies CJK, RTL, astral Unicode site initials, and scalable content recipes.',
          siteName: '🧬 Intl Lab',
          media: {
            image: {
              url: '/api/link-preview/v1/media?token=story_hero_intl_06',
              kind: 'card',
              status: 'ready',
              width: 768,
              height: 432,
            },
          },
        }
      if (host === 'overflow.example.com')
        return {
          href: url,
          title: url.includes('source-7')
            ? 'Overflow Source Seven'
            : 'Overflow Source Eight',
          description:
            'Revealed on View all without eager acquisition while folded.',
          siteName: 'Overflow Archive',
        }
      return new Response(JSON.stringify({ error: 'No preview metadata.' }), {
        status: 404,
        headers: { 'content-type': 'application/json' },
      })
    },
    ...(options.populated && {
      'GET /api/connections/v1/tools': () => ({ groups: POPULATED_ROSTER }),
      [`GET ${BASE}/skills`]: () => POPULATED_SKILLS,
    }),
    ...projectContextRoutes(now, { added }),
    [`GET ${BASE}/models`]: () => ({
      defaultRef: 'example/research',
      models: ['Research', 'Writing', 'Code', 'Vision', 'Fast', 'Reasoning', 'Local', 'Compact'].map((name) => ({
        ref: `example/${name.toLowerCase()}`,
        name: `${name} model`,
        source: 'catalog',
        context_length: 128000,
        architecture: { input_modalities: ['text', 'image'] },
        supported_parameters: ['tools', 'reasoning'],
        pricing: { prompt: '0.000001', completion: '0.000003' },
      })),
    }),
    [`GET ${BASE}/bootstrap`]: () => ({
      schema: 'theorem.chat.bootstrap.v1',
      tenantId: 'story',
      csrfToken: 'story',
      principalId: 'story',
      projects: { items: projects },
      uploadLimits: { maxCount: 10, maxTotalBytes: 256 * 1024 * 1024 },
    }),
    [`GET ${BASE}/projects`]: () => ({ items: projects }),
    [`GET ${BASE}/projects/:projectId/threads`]: ({ projectId }) => ({
      items: organization.threads
        .filter((thread) => thread.homeProjectId === projectId)
        .map((thread) => threadOf(thread.threadId)),
    }),
    [`GET ${BASE}/threads/:threadId`]: ({ threadId = '' }) => ({
      thread: threadOf(threadId),
      project: projects[0],
      branches: branchesOf(threadId),
      selectedBranch:
        branchesOf(threadId).find(({ branchId }) => branchId === selected.get(threadId)) ??
        branch(threadId),
      messages: [
        ...(readingThreadMessages(threadId, now) ?? []),
        ...(options.terminalReadability && threadId === 'thread-python-sdk'
          ? terminalReadabilityHistory(threadId, now)
          : options.projectInventory && threadId === 'thread-python-sdk'
          ? [
              {
                ...message('sdk-draft', 'assistant', 'The first Python client draft is ready.', now - 20_000),
                threadId,
                runId: 'run-sdk-earlier',
              },
              {
                ...message('sdk-review', 'assistant', 'Checking the client against the published response schema.', now - 10_000),
                threadId,
                runId: 'run-sdk-review',
              },
              {
                ...message('sdk-work', 'assistant', 'The generated client now handles paginated responses.', now - 5_000),
                threadId,
                runId: 'run-sdk',
              },
            ]
          : []),
        ...(threadId !== 'thread-app-gallery'
          ? []
          : options.populated
            ? populatedMessages(now)
            : threadMessages(now)),
        ...cabinetMessages(threadId, now),
        ...(sentMessages.get(threadId) ?? []),
      ],
    }),
    [`POST ${BASE}/threads/:threadId/messages`]: async ({ threadId = '' }, request) => {
      const payload = (await request.json().catch(() => ({}))) as { text?: string }
      const text = typeof payload.text === 'string' ? payload.text : ''
      runCounter += 1
      const userMessageId = `msg-sent-user-${runCounter}`
      const assistantMessageId = `msg-sent-assistant-${runCounter}`
      const runId = `run-reading-${runCounter}`
      const atMs = Date.now()
      const existing = sentMessages.get(threadId) ?? []
      existing.push({
        ...message(userMessageId, 'user', text, atMs),
        threadId,
      })
      sentMessages.set(threadId, existing)
      threadRevisions.set(threadId, (threadRevisions.get(threadId) ?? 1) + 1)
      activeRuns.set(runId, { threadId, assistantMessageId, cancelled: false })
      return new Response(
        JSON.stringify({
          record: { messageId: userMessageId },
          run: { runId },
        }),
        {
          status: 201,
          headers: { 'content-type': 'application/json' },
        },
      )
    },
    [`GET ${BASE}/runs/:runId/events`]: ({ runId = '' }, request) => {
      const runState = activeRuns.get(runId)
      const encoder = new TextEncoder()
      const stream = new ReadableStream<Uint8Array>({
        async start(controller) {
          const emit = (seq: number, sourceEventType: string, payload: Record<string, unknown>) => {
            controller.enqueue(
              encoder.encode(
                `data: ${JSON.stringify({
                  schema: 'theorem-chat/1',
                  runId,
                  seq,
                  sourceEventType,
                  payload,
                })}\n\n`,
              ),
            )
          }
          let seq = 1
          let latestText = ''
          for (const stepText of STREAMED_SPEC_REPLY_STEPS) {
            if (request.signal.aborted || runState?.cancelled) {
              emit(seq++, 'RUN.CANCELLED', {})
              controller.close()
              return
            }
            latestText = stepText
            emit(seq++, 'CHAT.MESSAGE.PART', {
              part: { partId: `part-${runId}`, type: 'text', text: stepText },
            })
            await new Promise((resolve) => setTimeout(resolve, 160))
          }
          if (runState && !runState.cancelled && !request.signal.aborted) {
            const list = sentMessages.get(runState.threadId) ?? []
            list.push({
              ...message(runState.assistantMessageId, 'assistant', latestText, Date.now()),
              threadId: runState.threadId,
            })
            sentMessages.set(runState.threadId, list)
            threadRevisions.set(
              runState.threadId,
              (threadRevisions.get(runState.threadId) ?? 1) + 1,
            )
            emit(seq++, 'CHAT.MESSAGE.PERSISTED', {
              role: 'assistant',
              messageId: runState.assistantMessageId,
            })
            emit(seq++, 'RUN.CLOSED', {})
          } else {
            emit(seq++, 'RUN.CANCELLED', {})
          }
          controller.close()
        },
      })
      return new Response(stream, {
        headers: { 'content-type': 'text/event-stream' },
      })
    },
    [`POST ${BASE}/runs/:runId/cancel`]: ({ runId = '' }) => {
      const runState = activeRuns.get(runId)
      if (runState) runState.cancelled = true
      return { runId, cancelled: true }
    },
    [`PATCH ${BASE}/threads/:threadId`]: async ({ threadId = '' }, request) => {
      const { selectedBranchId } = (await request.json()) as { selectedBranchId?: string }
      if (selectedBranchId) selected.set(threadId, selectedBranchId)
      return {
        record: threadOf(threadId),
        receipt: {
          receiptId: `receipt-${threadId}`,
          schema: 'theorem.chat.mutation_receipt.v1',
          operation: 'thread.update',
          requestHash: 'story',
          idempotencyKeyHash: 'story',
          resourceId: threadId,
          revision: 1,
          createdAtMs: now,
          reused: false,
        },
      }
    },
    [`GET /api/documents/v2/documents`]: async () => ({
      documents: (await Promise.all([...notes.keys()].map(snapshot))).map((s) => s?.summary),
    }),
    'GET /api/documents/v2/collections': () => ({ collections: [] }),
    [`POST /api/documents/v2/documents`]: async (_, request) => {
      const documentId = `doc-new-${notes.size}`
      notes.set(documentId, await writtenMarkdown(request))
      return { document: (await snapshot(documentId))?.summary }
    },
    [`GET /api/documents/v2/documents/:documentId`]: async ({ documentId = '' }) =>
      readDocument(decodeURIComponent(documentId)),
    // The block editor bootstraps its Automerge page here, not from the read above.
    [`GET /api/documents/v2/documents/:documentId/snapshot`]: async ({ documentId = '' }) =>
      readDocument(decodeURIComponent(documentId)),
    // A story document does not change under the editor: the poll is answered
    // with no bytes and the cursor it asked from, at the same revision.
    [`GET /api/documents/v2/documents/:documentId/updates`]: async (
      { documentId = '' },
      request,
    ) => {
      const id = decodeURIComponent(documentId)
      const current = await readDocument(id)
      if (current instanceof Response) return current
      return {
        schema: 'theorem-document/2',
        documentId: id,
        updateBase64: '',
        versionVectorBase64: new URL(request.url).searchParams.get('since') ?? '',
        revision: current.summary.revision,
      }
    },
    [`PUT /api/documents/v2/documents/:documentId`]: async ({ documentId = '' }, request) => {
      const id = decodeURIComponent(documentId)
      notes.set(id, await writtenMarkdown(request))
      return { document: (await snapshot(id))?.summary }
    },
    [`GET /api/spaces/v1`]: () => ({
      spaces: [
        ...[...spaces.values()].map((entry) => ({
          revision: entry.revision,
          space: {
            id: entry.space.id,
            title: entry.space.title,
            archived: false,
          },
        })),
        {
          revision: 2,
          space: { id: 'canvas:architecture', title: 'Architecture Exploration', archived: false },
        },
        {
          revision: 1,
          space: { id: 'canvas:sprint-review', title: 'Sprint Review Board', archived: false },
        },
      ],
    }),
    'GET /api/spaces/v1/capability-graph': () => STUDIO_CAPABILITY_GRAPH,
    [`GET /api/spaces/v1/:spaceId`]: ({ spaceId = '' }) =>
      spaces.get(decodeURIComponent(spaceId)) ?? missing(),
    [`PUT /api/spaces/v1/:spaceId`]: async ({ spaceId = '' }, request) => {
      const body = (await request.json()) as Theorem.SpaceRecord
      const saved = { ...body, revision: body.revision + 1 }
      spaces.set(decodeURIComponent(spaceId), saved)
      return saved
    },
    [`POST ${BASE}/projects/:projectId/uploads`]: async (
      { projectId = '' },
      request,
    ) => {
      const uploadId = `upload-new-${uploads.size}`
      added.unshift(uploadedItem(decodeURIComponent(projectId), uploadId, request))
      uploads.set(
        uploadId,
        new Response(await request.arrayBuffer(), {
          headers: { 'content-type': request.headers.get('content-type') ?? '' },
        }),
      )
      return { record: { uploadId, state: 'ready' } }
    },
    [`GET ${BASE}/uploads/:uploadId/content`]: async ({ uploadId = '' }) => {
      const written = uploads.get(uploadId)
      if (written) return written.clone()
      const upload = uploadFixtures[uploadId]
      if (!upload) return missing()
      const bytes = await (await fetch(upload.url)).arrayBuffer()
      return new Response(bytes, { headers: { 'content-type': upload.mime } })
    },
    [`POST ${BASE}/library/uploads/:uploadId/retain`]: () => ({ retained: true }),
    [`GET ${BASE}/organization`]: () => organization,
    // A thread dragged into a project or out of every project stays where it was put.
    [`POST ${BASE}/threads/:threadId/placement`]: async ({ threadId }, request) => {
      const change = (await request.json()) as PlacementChange
      const index = organization.threads.findIndex((t) => t.threadId === threadId)
      if (index < 0) return missing()
      const atMs = Date.now()
      const thread = {
        ...organization.threads[index]!,
        memberships: applyPlacement(organization.threads[index]!.memberships, change, atMs),
      }
      organization.threads[index] = thread
      return {
        thread,
        event: { eventId: `story-${atMs}`, atMs, actor: 'user', kind: change.add?.length ? 'joined' : 'left', threadId },
      }
    },
    [`GET ${BASE}/runs/${POINTING_RUN}/delegations`]: () => ({
      delegations: [pointingDelegation],
    }),
    [`GET ${BASE}/runs/${POINTING_RUN}/delegations/${POINTING_DELEGATION}/content`]:
      () => new Response(POINTING_PATCH, { headers: { 'content-type': 'text/plain' } }),
    [`GET ${BASE}/librarian/history`]: () => ({
      items: organization.librarian.recent,
    }),
    [`GET ${BASE}/projects/:projectId/outputs`]: (_, request) => {
      // The authority filters and searches (the cabinet asks with `category` and `q`).
      const url = new URL(request.url)
      const category = url.searchParams.get('category')
      const q = (url.searchParams.get('q') ?? '').toLowerCase()
      const items = [
        { outputId: 'output-1', kind: 'app', category: 'app', title: 'Gallery prototype', threadId: 'thread-app-gallery', revisionCount: 3, updatedAtMs: now - 20 * 60_000 },
        { outputId: 'output-2', kind: 'artifact', category: 'document', mediaType: 'text/markdown', title: 'SDK surface', threadId: 'thread-python-sdk', revisionCount: 2, updatedAtMs: now - 40 * 60_000 },
        { outputId: 'output-3', kind: 'review', category: 'other', title: 'App gallery', threadId: 'thread-app-gallery', reviewId: review.reviewId, revisionCount: 1, updatedAtMs: now - 8 * 60_000 },
        { outputId: 'output-4', kind: 'artifact', category: 'document', mediaType: 'text/markdown', title: 'Survey notes', threadId: 'thread-python-sdk', revisionCount: 1, updatedAtMs: now - 3 * 60 * 60_000 },
        { outputId: 'output-5', kind: 'artifact', category: 'image', mediaType: 'image/png', title: 'Headland map', threadId: 'thread-app-gallery', revisionCount: 4, updatedAtMs: now - 5 * 60 * 60_000 },
        { outputId: 'output-6', kind: 'artifact', category: 'document', mediaType: 'text/markdown', title: 'Release checklist', threadId: 'thread-python-sdk', revisionCount: 2, updatedAtMs: now - 26 * 60 * 60_000 },
      ]
        // An output backed by a stored part names the artifact and revision the cabinet opens.
        .map((item) => ({
          ...item,
          description: CABINET_DESCRIPTIONS[item.outputId],
          ...(CABINET_ARTIFACTS.some((a) => a.outputId === item.outputId) && {
            artifactId: item.outputId,
            revision: cabinetRevision(item.outputId),
          }),
        }))
        .filter(
        (item) =>
          (!category || item.category === category) &&
          (!q || item.title.toLowerCase().includes(q)),
      )
      return { items, total: items.length }
    },
    [`GET ${BASE}/threads/:threadId/reviews`]: ({ threadId }) => ({
      items: !options.reviewless && threadId === review.threadId ? [review] : [],
    }),
    [`GET ${BASE}/reviews/:reviewId`]: () => review,
    [`POST ${BASE}/reviews/:reviewId/open`]: () => bump({ openedAtMs: Date.now() }),
    [`POST ${BASE}/reviews/:reviewId/close`]: () => bump({ closedAtMs: Date.now() }),
    [`PUT ${BASE}/reviews/:reviewId/draft`]: async (_, request) =>
      bump({ draft: (await request.json()) as ReviewResponse }),
    [`POST ${BASE}/reviews/:reviewId/submit`]: async (_, request) =>
      bump({
        status: 'answered',
        answer: {
          ...((await request.json()) as ReviewResponse),
          submittedAtMs: Date.now(),
          messageId: 'message-reply',
        },
      }),
    [`POST ${BASE}/reviews/:reviewId/cancel`]: () => bump({ status: 'cancelled' }),
    [`GET ${BASE}/reviews/:reviewId/shots/:shotId/content`]: ({ shotId = '' }) =>
      new Response(reviewShots[shotId], {
        headers: { 'content-type': 'image/svg+xml' },
      }),
    // No execution host is registered: marimo runs in the browser or waits.
    'GET /api/artifacts/v1/host': () => artifactHost('browser'),
    'GET /api/artifacts/v1/documents/:documentId/outputs': ({ documentId = '' }, request) => {
      const document = NOTEBOOK_DOCUMENTS[documentId]
      return document?.sourceRevision
        ? outputsAnswer(document.sourceRevision, document.runs, request)
        : missing()
    },
    'POST /api/environment/v1/tools/:name/call': async (params, request) => {
      const { name = '' } = params
      const body = (await request.clone().json().catch(() => ({}))) as Record<string, unknown>
      // Saved session graphs keep their own fixture: this route replaces the
      // one sessionGraphRoutes declares, so it hands their actions back.
      const sessionGraphs = sessionGraph['POST /api/environment/v1/tools/:name/call']!
      if (
        (name === 'programmable_graph' || name === 'programmable_graph_apply') &&
        typeof body.action === 'string' &&
        body.action.endsWith('_session_graph')
      )
        return sessionGraphs(params, request)
      if (name === 'programmable_graph' && body.action === 'list') {
        const listed = (await sessionGraphs(params, request)) as {
          result?: { session_graphs?: unknown }
        }
        return {
          ok: true,
          result: {
            catalog: { entries: [] },
            entries: [],
            programs: [],
            proposals: [],
            tables: [],
            versions: [],
            session_graphs: listed.result?.session_graphs ?? [],
          },
        }
      }
      if (name === 'programmable_graph') {
        if (body.action === 'validate_edge') {
          return { ok: true, result: { status: 'compatible' } }
        }
        if (body.action === 'validate') {
          return { ok: true, result: { ok: true, checks: [] } }
        }
        return {
          ok: true,
          result: {
            catalog: { entries: [] },
            entries: [],
            programs: [],
            proposals: [],
            tables: [],
            versions: [],
          },
        }
      }
      if (name === 'graph_compute' || name === 'graph_lint') {
        return {
          ok: true,
          result: {
            available: true,
            engines: [],
            report: { verdict: 'ok', diagnostics: [] },
          },
        }
      }
      return {
        ok: true,
        result: {
          tool: name,
          results: [],
          items: [],
          entries: [],
          programs: [],
          proposals: [],
          grants: [],
          events: [],
          affordances: [],
          matches: [],
          attachments: [],
          ...(body.action ? { action: body.action } : {}),
        },
      }
    },
    'GET /api/media/v1/assets/:assetId': ({ assetId = '' }) => {
      const decoded = decodeURIComponent(assetId)
      const svg = STUDIO_MEDIA_ASSETS[decoded] ?? STUDIO_MEDIA_ASSETS[assetId]
      return svg
        ? new Response(svg, { headers: { 'content-type': 'image/svg+xml' } })
        : missing()
    },
    'GET /api/artifacts/v1/mixed/:artifactId': ({ artifactId = '' }) =>
      artifactId === mixedArtifact.artifactId
        ? { artifact: mixedArtifact }
        : missing(),
    'POST /api/artifacts/v1/mixed/:artifactId/feedback': async (
      { artifactId = '' },
      request,
    ) => {
      if (artifactId !== mixedArtifact.artifactId) return missing()
      const body = (await request.json()) as {
        summary: string
        slotId?: string
        source?: NonNullable<MixedArtifactWire['feedback']>[number]['source']
      }
      const entry = {
        feedbackId: `fb:story-${(mixedArtifact.feedback?.length ?? 0) + 1}`,
        artifactRevision: mixedArtifact.revision,
        slotId: body.slotId ?? null,
        source: body.source ?? ('human_review' as const),
        status: 'open' as const,
        summary: body.summary,
        issues: [],
        authorPrincipal: 'user:Travis-Gilbert',
        createdAtMs: Date.now(),
      }
      mixedArtifact = {
        ...mixedArtifact,
        feedback: [...(mixedArtifact.feedback ?? []), entry],
      }
      return { artifact: mixedArtifact, feedback: entry }
    },
  }
}
