// SOURCING: the native tool seam in ../theorem/native.ts (`callTool`), the same way
// the earlier canvas reaches `programmable_graph` (../program/api.ts). The server's
// `patch` tool takes a PatchRequest and answers a PatchResponse. Everything in the
// interface goes through `sendPatch`, so tests and stories swap in a reference host.
import { useMutation } from '@tanstack/react-query'
import type { MutateOptions } from '@tanstack/react-query'
import { useLayoutEffect, useRef } from 'react'
import { bootstrap, subscribeSessionOwner } from '@/lib/theorem/client'
import type { MutationGuard } from '@/lib/theorem/client'
import { NativeToolError, callTool } from '@/lib/theorem/native'
import type {
  OperatorSpec,
  Patch,
  PatchRequest,
  PatchResponse,
  PatchSummary,
  PatchView,
  RunView,
} from './types'

export type PatchTransport = (request: PatchRequest) => Promise<PatchResponse>

const REFUSAL_FIELDS = ['refusal', 'result', 'structuredContent', 'error']

/** Find the `{code, message}` a refusal carries, wherever the envelope put it. */
function refusalIn(
  answer: unknown,
  depth = 0,
): { code: string; message: string } | undefined {
  if (typeof answer !== 'object' || answer === null || depth > 3)
    return undefined
  const fields = answer as Record<string, unknown>
  if (typeof fields.code === 'string' && typeof fields.message === 'string')
    return { code: fields.code, message: fields.message }
  for (const name of REFUSAL_FIELDS) {
    const found = refusalIn(fields[name], depth + 1)
    if (found) return found
  }
  return undefined
}

/**
 * The server says no through the native error envelope, which `callTool`
 * throws. A refusal is an ordinary answer in this protocol (a stale edit is
 * recovered from, not reported), so it is turned back into one here.
 */
export function refusedAnswer(error: unknown): PatchResponse | undefined {
  if (!(error instanceof NativeToolError)) return undefined
  const found = refusalIn(error.answer)
  return {
    result: 'refused',
    code: found?.code ?? error.code ?? 'not_allowed',
    message: found?.message ?? error.message,
  }
}

/** The server: the native `patch` tool. */
export async function nativePatchTransport(
  request: PatchRequest,
  guard?: MutationGuard,
): Promise<PatchResponse> {
  try {
    return await callTool<PatchResponse>('patch', request, guard)
  } catch (error) {
    const refused = refusedAnswer(error)
    if (refused) return refused
    throw error
  }
}

let transport: PatchTransport = nativePatchTransport

/** Replace the transport (tests, stories). Returns a function that restores it. */
export function setPatchTransport(next: PatchTransport): () => void {
  const previous = transport
  transport = next
  return () => {
    transport = previous
  }
}

/** Send one request to whatever holds the canvases. */
export function sendPatch(
  request: PatchRequest,
  guard?: MutationGuard,
): Promise<PatchResponse> {
  return guard ? nativePatchTransport(request, guard) : transport(request)
}

export type OpenPatchTransport = (
  request: PatchRequest,
  isCurrent?: () => boolean,
) => Promise<PatchResponse>

export type PatchAuthority = PatchTransport | string

/** Bind the default transport to the account that opened this canvas. */
export async function bindPatchTransport(
  isCurrent: () => boolean,
): Promise<{ send: OpenPatchTransport; authority: PatchAuthority }> {
  if (transport !== nativePatchTransport)
    return { send: transport, authority: transport }
  const { tenantId, principalId } = await bootstrap(true)
  if (!tenantId || !principalId)
    throw new Error('Could not verify the canvas account.')
  const owner = { tenantId, principalId }
  return {
    authority: JSON.stringify([tenantId, principalId]),
    send: (request, allowed = isCurrent) =>
      sendPatch(request, { owner, isCurrent: allowed }),
  }
}

/** Capture ownership before a caller can queue or pause the write. */
function beginPatchWrite(signal?: AbortSignal) {
  let invalidated = false
  let owner: MutationGuard['owner'] | undefined
  const isCurrent = () => !invalidated && !signal?.aborted
  const requireCurrent = () => {
    if (!isCurrent())
      throw new Error('The canvas request is no longer current.')
  }
  const dispose = () => {
    unsubscribe()
    signal?.removeEventListener('abort', invalidate)
    if (typeof window !== 'undefined')
      window.removeEventListener('pagehide', invalidate)
  }
  const invalidate = () => {
    invalidated = true
    dispose()
  }
  const unsubscribe = subscribeSessionOwner((next) => {
    if (
      owner &&
      (next?.tenantId !== owner.tenantId ||
        next.principalId !== owner.principalId)
    )
      invalidate()
  })
  if (typeof window !== 'undefined')
    window.addEventListener('pagehide', invalidate)
  signal?.addEventListener('abort', invalidate, { once: true })

  const selectedTransport = transport
  const verified = (async (): Promise<PatchTransport> => {
    requireCurrent()
    if (selectedTransport !== nativePatchTransport) return selectedTransport
    const pending = bootstrap()
    const session = await pending
    requireCurrent()
    if (bootstrap() !== pending || !session.tenantId || !session.principalId)
      throw new Error('Could not verify the canvas account.')
    owner = { tenantId: session.tenantId, principalId: session.principalId }
    const guard = { owner, isCurrent }
    return (request) => nativePatchTransport(request, guard)
  })()
  // A paused mutation may consume this rejection much later.
  void verified.catch(dispose)

  return {
    dispose,
    async run<T>(
      write: (send: PatchTransport) => Promise<T>,
      onSuccess?: (result: T) => void,
    ): Promise<T> {
      const send = await verified
      requireCurrent()
      const result = await write(send)
      requireCurrent()
      if (owner) {
        const pending = bootstrap()
        const session = await pending
        requireCurrent()
        if (
          bootstrap() !== pending ||
          session.tenantId !== owner.tenantId ||
          session.principalId !== owner.principalId
        )
          throw new Error(
            'The canvas account changed before the request could finish.',
          )
      }
      onSuccess?.(result)
      return result
    },
  }
}

export async function runPatchWrite<T>(
  write: (send: PatchTransport) => Promise<T>,
  signal?: AbortSignal,
  onSuccess?: (result: T) => void,
): Promise<T> {
  const operation = beginPatchWrite(signal)
  try {
    return await operation.run(write, onSuccess)
  } finally {
    operation.dispose()
  }
}

type PatchSubmission<T> = { input: T }
// React Query caches inputs, while account guards remain private to this module.
const pendingPatchWrites = new WeakMap<
  object,
  ReturnType<typeof beginPatchWrite>
>()

export function usePatchWrite<TInput, TResult>(
  write: (input: TInput, send: PatchTransport) => Promise<TResult>,
  onSuccess: (result: TResult, input: TInput) => void,
) {
  const lifetime = useRef<AbortController>(null)
  useLayoutEffect(() => {
    const controller = new AbortController()
    lifetime.current = controller
    return () => controller.abort()
  }, [])
  const mutation = useMutation({
    mutationFn: (submission: PatchSubmission<TInput>) => {
      const operation = pendingPatchWrites.get(submission)
      if (!operation)
        throw new Error('The canvas request is no longer current.')
      return operation.run(
        (send) => write(submission.input, send),
        (result) => onSuccess(result, submission.input),
      )
    },
  })

  const mutateAsync = (
    input: TInput,
    options?: MutateOptions<TResult, Error, TInput>,
  ) => {
    const operation = beginPatchWrite(
      lifetime.current?.signal ?? AbortSignal.abort(),
    )
    const submission = { input }
    pendingPatchWrites.set(submission, operation)
    return mutation
      .mutateAsync(submission, {
        onSuccess: (data, submitted, context, mutationContext) =>
          options?.onSuccess?.(data, submitted.input, context, mutationContext),
        onError: (error, submitted, context, mutationContext) =>
          options?.onError?.(error, submitted.input, context, mutationContext),
        onSettled: (data, error, submitted, context, mutationContext) =>
          options?.onSettled?.(
            data,
            error,
            submitted.input,
            context,
            mutationContext,
          ),
      })
      .finally(() => {
        operation.dispose()
        pendingPatchWrites.delete(submission)
      })
  }

  return {
    ...mutation,
    variables: mutation.variables?.input,
    mutateAsync,
    mutate: (
      input: TInput,
      options?: MutateOptions<TResult, Error, TInput>,
    ) => {
      void mutateAsync(input, options).catch(() => {})
    },
  }
}

/** A request the host refused, with its stable code. */
export class PatchRefused extends Error {
  readonly code: string
  constructor(code: string, message: string) {
    super(message)
    this.name = 'PatchRefused'
    this.code = code
  }
}

type ResultOf<TResult extends PatchResponse['result']> = Extract<
  PatchResponse,
  { result: TResult }
>

/** Unwrap one expected answer; a refusal or an unexpected answer throws. */
export function answerOf<TResult extends PatchResponse['result']>(
  response: PatchResponse,
  result: TResult,
): ResultOf<TResult> {
  if (response.result === 'refused')
    throw new PatchRefused(response.code, response.message)
  if (response.result !== result)
    throw new PatchRefused(
      'unexpected',
      `Expected a ${result} answer, got ${response.result}`,
    )
  return response as ResultOf<TResult>
}

export const patchKeys = {
  all: ['patch'] as const,
  list: () => ['patch', 'list'] as const,
  catalog: () => ['patch', 'catalog'] as const,
}

export async function listPatches(
  send: PatchTransport = sendPatch,
): Promise<Array<PatchSummary>> {
  return answerOf(await send({ action: 'list' }), 'patches').patches
}

export async function createPatch(
  args: { title?: string; space_id?: string; patch?: Patch },
  send?: PatchTransport,
): Promise<PatchView> {
  if (!send) return runPatchWrite((bound) => createPatch(args, bound))
  return answerOf(await send({ action: 'create', ...args }), 'patch').view
}

export async function movePatch(
  patchId: string,
  spaceId: string | null,
  send?: PatchTransport,
): Promise<PatchView> {
  if (!send) return runPatchWrite((bound) => movePatch(patchId, spaceId, bound))
  return answerOf(
    await send({ action: 'move', patch_id: patchId, space_id: spaceId }),
    'patch',
  ).view
}

export async function renamePatch(
  patchId: string,
  title: string,
  send?: PatchTransport,
): Promise<PatchView> {
  if (!send) return runPatchWrite((bound) => renamePatch(patchId, title, bound))
  return answerOf(
    await send({
      action: 'edit',
      patch_id: patchId,
      edits: [{ edit: 'set_title', title }],
    }),
    'patch',
  ).view
}

export async function deletePatch(
  patchId: string,
  send?: PatchTransport,
): Promise<void> {
  if (!send) return runPatchWrite((bound) => deletePatch(patchId, bound))
  answerOf(await send({ action: 'delete', patch_id: patchId }), 'deleted')
}

export async function loadCatalog(
  send: PatchTransport = sendPatch,
): Promise<Array<OperatorSpec>> {
  return answerOf(await send({ action: 'catalog' }), 'catalog').operators
}

export async function getView(
  patchId: string,
  send: PatchTransport = sendPatch,
): Promise<PatchView> {
  return answerOf(await send({ action: 'get', patch_id: patchId }), 'patch')
    .view
}

export async function adoptProgramRun(
  patchId: string,
  nodeId: string,
  programRunId: string,
  send?: PatchTransport,
  programNodeId?: string,
): Promise<PatchView> {
  if (!send)
    return runPatchWrite((bound) =>
      adoptProgramRun(patchId, nodeId, programRunId, bound, programNodeId),
    )
  return answerOf(
    await send({
      action: 'adopt_program_run',
      patch_id: patchId,
      node_id: nodeId,
      program_run_id: programRunId,
      ...(programNodeId ? { program_node_id: programNodeId } : {}),
    }),
    'patch',
  ).view
}

export function runOf(response: PatchResponse): RunView {
  return answerOf(response, 'run').run
}
