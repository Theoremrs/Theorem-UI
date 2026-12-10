// SOURCING: the native tool seam in ../theorem/native.ts (`callTool`), the same way
// the earlier canvas reaches `programmable_graph` (../program/api.ts). The server's
// `patch` tool takes a PatchRequest and answers a PatchResponse. Everything in the
// interface goes through `sendPatch`, so tests and stories swap in a reference host.
import { callTool } from '@/lib/theorem/native'
import type {
  OperatorSpec,
  PatchRequest,
  PatchResponse,
  PatchSummary,
  PatchView,
  RunView,
} from './types'

export type PatchTransport = (request: PatchRequest) => Promise<PatchResponse>

/** The server: the native `patch` tool. */
export const nativePatchTransport: PatchTransport = (request) =>
  callTool<PatchResponse>('patch', request)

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
export function sendPatch(request: PatchRequest): Promise<PatchResponse> {
  return transport(request)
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
  args: { title?: string; space_id?: string },
  send: PatchTransport = sendPatch,
): Promise<PatchView> {
  return answerOf(await send({ action: 'create', ...args }), 'patch').view
}

export async function movePatch(
  patchId: string,
  spaceId: string | null,
  send: PatchTransport = sendPatch,
): Promise<PatchView> {
  return answerOf(
    await send({ action: 'move', patch_id: patchId, space_id: spaceId }),
    'patch',
  ).view
}

export async function renamePatch(
  patchId: string,
  title: string,
  send: PatchTransport = sendPatch,
): Promise<PatchView> {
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
  send: PatchTransport = sendPatch,
): Promise<void> {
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

export function runOf(response: PatchResponse): RunView {
  return answerOf(response, 'run').run
}
