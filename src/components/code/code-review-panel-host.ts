// SOURCING: what a customize host may change about the one Review panel: group
// its file rows, or show it without any way to act. Supplied by context so the
// stock module renders the same panel whether or not anything is customized.
import { createContext } from 'react'
import type { ReviewGroup } from '@/lib/customize/grouping'
import type { ParsedDiffFile } from './unified-diff-parser'

export interface ReviewGroupingInput {
  readonly files: readonly ParsedDiffFile[]
  readonly sourceKind: 'working' | 'staged' | 'branch' | 'run'
  readonly headOid: string
  readonly runId?: string
}

export interface ReviewGrouping {
  /** Rejects with the reason when the function or its output is refused. */
  readonly group: (
    input: ReviewGroupingInput,
  ) => Promise<readonly ReviewGroup[]>
}

export interface ReviewHostView {
  readonly grouping?: ReviewGrouping | null
  /** No stage, unstage, discard, commit, attach or draft edit can be made. */
  readonly readOnly?: boolean
  /** Incremented when the host is asked to re-read the review. */
  readonly refreshNonce?: number
}

export const ReviewHostViewContext = createContext<ReviewHostView>({})
