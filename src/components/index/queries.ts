// SOURCING: @tanstack/react-query (server state for the Index workspace, documents and filing through ./api)
import {
  useMutation,
  useMutationState,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import type { QueryClient } from '@tanstack/react-query'
import { useEffect, useRef } from 'react'
import { AccountChanged } from '@/components/connections/personal-context-api'
import { useSessionOwner } from '@/components/connections/personal-context-owner'
import { hasStatus, isSignedOut } from '@/lib/theorem/client'
import type { MutationGuard } from '@/lib/theorem/client'
import { asOwner, readFor } from './account'
import * as api from './api'
import { RulesNotServed } from './api'
import type { ViewDraft } from './api'
import { scopeKey } from './contract'
import type {
  Binding,
  IndexPolicy,
  IndexView,
  PreferenceStatement,
  Proposal,
  Scope,
} from './contract'
import { useWorkTracker } from '@/components/work/settings'
import { libraryRecord } from './library'
import { observer } from './observe'

const INDEX = ['theorem', 'index'] as const
const keys = {
  views: (scope: Scope, archived: boolean) =>
    [...INDEX, 'views', scopeKey(scope), archived] as const,
  view: (viewId: string) => [...INDEX, 'view', viewId] as const,
  proposals: (scope: Scope) =>
    [...INDEX, 'proposals', scopeKey(scope)] as const,
  interpretations: (scope: Scope) =>
    [...INDEX, 'interpretations', scopeKey(scope)] as const,
  policy: [...INDEX, 'policy'] as const,
  library: [...INDEX, 'library'] as const,
  collections: [...INDEX, 'collections'] as const,
  filingRules: [...INDEX, 'filing-rules'] as const,
  filingRuleDocuments: (ruleId: string, owner: string) =>
    [...INDEX, 'filing-rule-documents', owner, ruleId] as const,
  binding: (binding: Binding) => [...INDEX, 'binding', binding] as const,
  document: (documentId: string) => [...INDEX, 'document', documentId] as const,
  filings: (documentId: string) => [...INDEX, 'filings', documentId] as const,
  recordFilings: (documentId: string) =>
    [...INDEX, 'record-filings', documentId] as const,
}

/** Writes that change filing, so a running view knows to read again. */
const MATERIAL = [...INDEX, 'material'] as const

const retry = (failures: number, error: unknown) =>
  !isSignedOut(error) && !(error instanceof AccountChanged) && failures < 1

/** `owner` keeps one account's answer from being shown to the next. */
export const useCollections = (owner?: string) =>
  useQuery({
    queryKey: owner ? [...keys.collections, owner] : keys.collections,
    queryFn: () =>
      owner ? readFor(owner, api.listCollections) : api.listCollections(),
    staleTime: 30_000,
    retry,
  })

export const filingRulesKey = keys.filingRules

/** Drops what the rules screen or inspector read for an account that is no longer signed in. */
export function forgetFilingRules(client: QueryClient, owner: string) {
  for (const queryKey of [
    [...keys.filingRules, owner],
    [...keys.collections, owner],
    [...INDEX, 'filing-rule-documents', owner],
  ])
    client.removeQueries({ queryKey })
  client.removeQueries({ queryKey: keys.filingRules, exact: true })
}

/** Tracks the signed-in owner and forgets the earlier account's filing-rule cache on switch. */
export function useFilingOwner() {
  const client = useQueryClient()
  const session = useSessionOwner()
  const { owner } = session
  const held = useRef<string>(undefined)
  useEffect(() => {
    if (held.current !== undefined && held.current !== owner)
      forgetFilingRules(client, held.current)
    held.current = owner
  }, [client, owner])
  return session
}

export const useFilingRules = (owner?: string, enabled = true) =>
  useQuery({
    queryKey: owner ? [...keys.filingRules, owner] : keys.filingRules,
    queryFn: () =>
      owner ? readFor(owner, api.listFilingRules) : api.listFilingRules(),
    enabled,
    staleTime: 10_000,
    // A refusal, account switch, or absent route does not improve by asking again.
    retry: (failures, error) =>
      !(error instanceof AccountChanged) &&
      !(error instanceof RulesNotServed) &&
      !hasStatus(error, 401, 403, 404, 405, 501) &&
      failures < 1,
  })

export const useFilingRuleDocuments = (
  ruleId: string,
  enabled: boolean,
  owner: string,
) =>
  useQuery({
    queryKey: keys.filingRuleDocuments(ruleId, owner),
    queryFn: () => readFor(owner, () => api.filingRuleDocuments(ruleId)),
    enabled: enabled && Boolean(owner),
    retry,
  })

export const useViews = (scope: Scope, archived = false) =>
  useQuery({
    queryKey: keys.views(scope, archived),
    queryFn: () => api.listViews(scope, archived),
    staleTime: 10_000,
    // The improver adds views in the background, on the proposals' rhythm.
    refetchInterval: 60_000,
    retry,
  })

export const useStoredView = (viewId: string | undefined) =>
  useQuery({
    queryKey: keys.view(viewId ?? ''),
    queryFn: () => api.readView(viewId!),
    enabled: !!viewId,
    // The improver works in the background; a quiet poll shows its results.
    refetchInterval: 60_000,
    retry,
  })

export const useProposals = (scope: Scope) =>
  useQuery({
    queryKey: keys.proposals(scope),
    queryFn: () => api.listProposals(scope, ['proposed', 'applied']),
    refetchInterval: 60_000,
    retry,
  })

export const useInterpretations = (scope: Scope, enabled: boolean) =>
  useQuery({
    queryKey: keys.interpretations(scope),
    queryFn: () => api.listInterpretations(scope),
    enabled,
    retry,
  })

export const usePolicy = () =>
  useQuery({ queryKey: keys.policy, queryFn: api.readPolicy, retry })

export const useBinding = (binding: Binding | undefined) =>
  useQuery({
    queryKey: keys.binding(binding ?? { kind: 'collections' }),
    queryFn: () => api.runBinding(binding!),
    enabled: !!binding,
    staleTime: 10_000,
    retry,
  })

export const useDocument = (documentId: string | undefined) =>
  useQuery({
    queryKey: keys.document(documentId ?? ''),
    queryFn: () => api.readDocument(documentId!),
    enabled: !!documentId,
    retry,
  })

export const useFilings = (documentId: string | undefined) =>
  useQuery({
    queryKey: keys.filings(documentId ?? ''),
    queryFn: () => api.filingHistory(documentId!),
    enabled: !!documentId,
    retry,
  })

/** The records a document is about, why, and the corrections made to that. */
export const useRecordFilings = (documentId: string | undefined) =>
  useQuery({
    queryKey: keys.recordFilings(documentId ?? ''),
    queryFn: () => api.recordFilingHistory(documentId!),
    enabled: !!documentId,
    retry,
  })

/**
 * Publishes this build's component library when Theorem holds a different
 * one, so the improver composes against exactly what this build renders.
 */
export function useLibraryPublication() {
  // Theorem is told about the Work components only while the tracker is on.
  // Both libraries share the one slot on the server, so every switch and
  // every mount looks at what the server holds again: a cached answer from
  // the other switch would skip the publication and leave Theorem composing
  // against a library this build no longer renders. The digest check keeps
  // the publication itself to the times the server's copy differs.
  const tracker = useWorkTracker()
  const work = tracker.state === 'on'
  return useQuery({
    queryKey: [...keys.library, work] as const,
    queryFn: async () => {
      const [published, record] = await Promise.all([
        api.readLibrary(),
        libraryRecord(work),
      ])
      if (published?.digest === record.digest) return published
      return api.publishLibrary(record)
    },
    enabled: tracker.state !== 'loading',
    staleTime: 0,
    refetchOnWindowFocus: false,
    retry,
  })
}

/** Every write that changes views refreshes the lists, the view and the proposals. */
function useInvalidateIndex() {
  const queryClient = useQueryClient()
  return () =>
    queryClient.invalidateQueries({
      predicate: ({ queryKey }) =>
        queryKey[0] === INDEX[0] &&
        queryKey[1] === INDEX[1] &&
        ['views', 'view', 'proposals'].includes(String(queryKey[2])),
    })
}

function useViewWrite<TArgs>(run: (args: TArgs) => Promise<IndexView>) {
  const invalidate = useInvalidateIndex()
  return useMutation({ mutationFn: run, onSuccess: () => invalidate() })
}

export const useCreateView = () =>
  useViewWrite(({ scope, draft }: { scope: Scope; draft: ViewDraft }) =>
    api.createView(scope, draft),
  )

export const useReviseView = () =>
  useViewWrite(
    ({
      viewId,
      expectedRevision,
      draft,
    }: {
      viewId: string
      expectedRevision: number
      draft: ViewDraft
    }) => api.reviseView(viewId, expectedRevision, draft),
  )

export const useRestoreView = () =>
  useViewWrite(
    ({
      viewId,
      expectedRevision,
      revision,
    }: {
      viewId: string
      expectedRevision: number
      revision: number
    }) => api.restoreView(viewId, expectedRevision, revision),
  )

export const usePinView = () =>
  useViewWrite(({ viewId, pinned }: { viewId: string; pinned: boolean }) =>
    api.pinView(viewId, pinned),
  )

export const useArchiveView = () =>
  useViewWrite(({ viewId, archived }: { viewId: string; archived: boolean }) =>
    api.archiveView(viewId, archived),
  )

export function useProposalAction() {
  const invalidate = useInvalidateIndex()
  return useMutation({
    mutationFn: async ({
      proposal,
      action,
      reason,
    }: {
      proposal: Proposal
      action: 'accept' | 'dismiss' | 'revert'
      reason?: string
    }) => {
      if (action === 'accept') return api.acceptProposal(proposal.proposalId)
      if (action === 'revert') return api.revertProposal(proposal.proposalId)
      observer().record({
        kind: 'proposal_dismissed',
        scope: proposal.scope,
        viewId: proposal.targetViewId,
        detail: { proposalId: proposal.proposalId },
      })
      return {
        proposal: await api.dismissProposal(proposal.proposalId, reason),
      }
    },
    onSuccess: () => invalidate(),
  })
}

export function useRecordValidation() {
  const invalidate = useInvalidateIndex()
  return useMutation({
    mutationFn: ({
      proposalId,
      ok,
      detail,
    }: {
      proposalId: string
      ok: boolean
      detail: string
    }) => api.recordValidation(proposalId, { ok, detail }),
    onSuccess: () => invalidate(),
  })
}

export const useSetPreference = () =>
  useMutation({
    mutationFn: (input: {
      scope: Scope
      statement: PreferenceStatement
      viewId?: string
      subjects?: string[]
      value?: string
      note?: string
    }) => api.setPreference(input),
  })

export function useWritePolicy() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (policy: IndexPolicy) => api.writePolicy(policy),
    onSuccess: (policy) => queryClient.setQueryData(keys.policy, policy),
  })
}

export function useCreateCollection() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (name: string) => api.createCollection(name),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: keys.collections }),
  })
}

/** Filing changes membership, so documents, bindings and collections refresh with it. */
function useInvalidateMaterial() {
  const queryClient = useQueryClient()
  return () =>
    queryClient.invalidateQueries({
      predicate: ({ queryKey }) =>
        queryKey[0] === INDEX[0] &&
        queryKey[1] === INDEX[1] &&
        [
          'collections',
          'binding',
          'document',
          'filings',
          'record-filings',
        ].includes(String(queryKey[2])),
    })
}

/**
 * Changes whenever a filing write in this page succeeds, in whatever order
 * they finish: it names every succeeded write, not the latest submitted. A
 * view's bindings run inside OpenUI's own query manager, which reads again
 * only when asked. (A write leaving the mutation cache changes it too, which
 * costs one extra read.)
 */
export const useMaterialChanged = () =>
  useMutationState({
    filters: { mutationKey: MATERIAL, status: 'success' },
    select: (mutation) => mutation.mutationId,
  }).join()

export function useFileDocument() {
  const invalidate = useInvalidateMaterial()
  return useMutation({
    mutationKey: MATERIAL,
    mutationFn: (input: {
      documentId: string
      revision: { position: number; contentDigest: string }
    }) => api.fileDocument(input.documentId, input.revision),
    onSuccess: () => invalidate(),
  })
}

export function useCorrectFiling() {
  const invalidate = useInvalidateMaterial()
  return useMutation({
    mutationKey: MATERIAL,
    mutationFn: (input: {
      receiptId: string
      destinationCollectionId: string
      /** Present when the change may be sent only for this person. */
      owner?: string
    }) => {
      const send = (guard?: MutationGuard) =>
        api.correctFiling(input.receiptId, input.destinationCollectionId, guard)
      return input.owner ? asOwner(input.owner, send) : send()
    },
    onSuccess: () => invalidate(),
  })
}

export function useUndoCorrection() {
  const invalidate = useInvalidateMaterial()
  return useMutation({
    mutationKey: MATERIAL,
    mutationFn: (correctionId: string) => api.undoCorrection(correctionId),
    onSuccess: () => invalidate(),
  })
}

/** Move a record link, or with `recordItemId: null` say the document is not about that record. */
export function useCorrectRecordFiling() {
  const invalidate = useInvalidateMaterial()
  return useMutation({
    mutationKey: MATERIAL,
    mutationFn: (input: { receiptId: string; recordItemId: string | null }) =>
      api.correctRecordFiling(input.receiptId, input.recordItemId),
    onSuccess: () => invalidate(),
  })
}

export function useUndoRecordFiling() {
  const invalidate = useInvalidateMaterial()
  return useMutation({
    mutationKey: MATERIAL,
    mutationFn: (correctionId: string) => api.undoRecordFiling(correctionId),
    onSuccess: () => invalidate(),
  })
}
