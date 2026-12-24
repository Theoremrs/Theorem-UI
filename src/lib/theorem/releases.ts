// SOURCING: zod (the release service's `theorem.release-status/1` is parsed at the boundary), @tanstack/react-query (polling server state), @theoremharness/sdk TheoremError (so the shell's error helpers read these refusals too), as ./observe
import { queryOptions, useQuery } from '@tanstack/react-query'
import { TheoremError } from '@theoremharness/sdk'
import { useState } from 'react'
import { z } from 'zod'
import { hasStatus } from './client'

export const ENGINE = 'Theoremrs/Theorem'
export const UI = 'Theoremrs/Theorem-UI'

const text = z.string().nullish()
/** An address the page may link to: https, or http on this computer. */
export const isWebLink = (address: string) =>
  /^(https:\/\/|http:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$))/.test(address)
const web = z.string().refine(isWebLink)
/** A commit for each repository. */
const sourceShape = z.record(z.string(), z.string())

const previewShape = z.object({
  name: z.string(),
  url: web,
  sign_in: z.string(),
  expires_at: z.string(),
  tunnel: z.string(),
})

const environmentShape = z.object({
  name: z.string(),
  url: web.nullish(),
  state: z.string(),
  message: text,
  observed_at: text,
  deployed: z
    .object({
      source: sourceShape,
      release: text,
      /** What serves there: the server's digest, the Worker's version. */
      identity: z.record(z.string(), z.unknown()).nullish(),
      by: text,
      at: text,
    })
    .nullish(),
})

const stepShape = z.object({
  state: z.string(),
  seconds: z.number().nullish(),
  reused: z.boolean().nullish(),
  message: text,
  at: text,
})

const buildShape = z.object({
  id: z.string(),
  state: z.string(),
  by: text,
  at: text,
  release: text,
  message: text,
  source: sourceShape,
  reused: z.record(z.string(), z.unknown()),
  steps: z.record(z.string(), stepShape),
})

const gateShape = z.object({
  id: z.string(),
  state: z.string(),
  summary: z.string(),
  at: text,
})

const linksShape = z.object({
  sessions: z.array(z.string()),
  pulls: z.array(z.string()),
  previews: z.array(z.string()),
  merged: z.object({
    basis: z.string(),
    count: z.number().nullish(),
    items: z.array(
      z.object({ number: z.number(), title: z.string(), url: web }),
    ),
  }),
})

const releaseShape = z.object({
  id: z.string(),
  state: z.string(),
  created_at: z.string(),
  origin: z.object({
    run: z
      .object({ id: z.union([z.string(), z.number()]), conclusion: text })
      .nullish(),
  }),
  source: z.record(
    z.string(),
    z.object({
      revision: z.string(),
      subject: text,
      main: z.object({ state: z.string(), behind: z.number().nullish() }),
    }),
  ),
  gates: z.record(
    z.string(),
    z.object({
      items: z.array(gateShape),
      passed: z.number(),
      total: z.number(),
    }),
  ),
  links: z.record(z.string(), linksShape),
  /** Absent from a release service that has no previews yet. */
  previews: z.array(previewShape).default([]),
  updated_at: text,
  steps: z.record(z.string(), stepShape),
  progress: z.object({ running: z.boolean(), active: z.array(z.string()) }),
})

/** A release whose record or parts could not be read. It says why. */
const unreadableShape = z.object({
  id: z.string(),
  state: z.literal('unreadable'),
  message: z.string(),
})

const statusShape = z.object({
  schema: z.literal('theorem.release-status/1'),
  generated_at: z.string().refine((at) => !Number.isNaN(Date.parse(at))),
  main: z.record(
    z.string(),
    z.object({
      revision: text,
      subject: text,
      message: text,
      fetched_at: text,
    }),
  ),
  environments: z.record(z.string(), environmentShape),
  holds: z.array(
    z.object({
      id: z.string(),
      reason: z.string(),
      environments: z.array(z.string()),
      at: z.string(),
    }),
  ),
  policy: z.object({ basis: z.string() }),
  builds: z.object({
    waiting: z
      .object({ source: sourceShape, stalled: z.boolean().nullish() })
      .nullish(),
    items: z.array(buildShape),
  }),
  releases: z.array(z.union([unreadableShape, releaseShape])),
})

export type ReleaseStatus = z.infer<typeof statusShape>
export type ReleaseEnvironment = z.infer<typeof environmentShape>
export type ReleaseSteps = Record<string, z.infer<typeof stepShape>>
export type ReleaseBuild = z.infer<typeof buildShape>
export type Release = z.infer<typeof releaseShape>
export type UnreadableRelease = z.infer<typeof unreadableShape>

export async function readReleaseStatus(
  signal?: AbortSignal,
): Promise<ReleaseStatus> {
  const response = await fetch('/api/releases/v1/status', {
    headers: { accept: 'application/json' },
    signal,
  })
  if (!response.ok)
    throw new TheoremError({
      statusCode: response.status,
      body: await response.json().catch(() => undefined),
    })
  let body: unknown
  try {
    body = await response.json()
  } catch {
    throw new Error('The answer did not arrive whole.')
  }
  const parsed = statusShape.safeParse(body)
  if (!parsed.success)
    throw new Error(
      'The release service answered in a form this page does not read. The two may be different versions.',
    )
  return parsed.data
}

/** A refusal that asking again will not change. It ends the reads. */
export const isRefused = (error: unknown) => hasStatus(error, 401, 403, 404)

export const RELEASES_REFRESH_MS = 10_000

export const releaseStatusQuery = () =>
  queryOptions({
    queryKey: ['theorem', 'releases'],
    queryFn: ({ signal, client, queryKey }) =>
      readReleaseStatus(signal).catch((error: unknown) => {
        // What was read before a refusal is no longer this person's to see,
        // also when a later read fails in another way.
        if (isRefused(error))
          client
            .getQueryCache()
            .find({ queryKey })
            ?.setState({ data: undefined })
        throw error
      }),
    refetchInterval: ({ state }) =>
      isRefused(state.error) ? false : RELEASES_REFRESH_MS,
    retry: false,
  })

/** While nothing could be read yet, each new try clears the query's error. The last one stands until that try ends. */
export function useReleaseStatus() {
  const { data, error, isFetching, refetch } = useQuery(releaseStatusQuery())
  const [last, setLast] = useState(error)
  if (!isFetching && last !== error) setLast(error)
  return {
    data,
    error: isFetching && !data ? last : error,
    isFetching,
    refetch,
  }
}
