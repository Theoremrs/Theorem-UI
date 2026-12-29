// SOURCING: @theoremharness/sdk TheoremError and ./client's mutate (CSRF, idempotency key, one
// retry on 403) over the platform fetch. The generated SDK has no method for these Theorem
// routes yet; a failure is raised as the SDK's own error, so describeError reads it.
import { TheoremError } from '@theoremharness/sdk'
import { mutate } from './client'

/** A path on this origin, spelled whole as the SDK spells its own requests. */
export const ownOrigin = (path: string) =>
  new URL(path, window.location.origin).href

/** The answer of a same-origin Theorem route, or the error it refused with. */
export async function routeAnswer(response: Response): Promise<Response> {
  if (response.ok) return response
  const body: unknown = await response.json().catch(() => undefined)
  throw new TheoremError({
    statusCode: response.status,
    body,
    message: `Theorem answered ${response.status}`,
  })
}

export async function getRoute<T>(
  path: string,
  signal?: AbortSignal,
): Promise<T> {
  const response = await routeAnswer(
    await window.fetch(ownOrigin(path), {
      headers: { accept: 'application/json' },
      ...(signal && { signal }),
    }),
  )
  return (await response.json()) as T
}

/** A mutation of a route, under the same CSRF and idempotency path as a program run. */
export function postRoute<T>(
  path: string,
  body: BodyInit,
  contentType: string,
  /** The key a repeat of the same submission keeps, so Theorem sees one request. */
  idempotencyKey?: string,
): Promise<T> {
  return mutate<T>(async (headers) => {
    const response = await routeAnswer(
      await window.fetch(ownOrigin(path), {
        method: 'POST',
        headers: { ...headers, 'content-type': contentType },
        body,
      }),
    )
    return (await response.json()) as T
  }, undefined, undefined, idempotencyKey)
}

export const postJson = <T>(
  path: string,
  value: unknown,
  idempotencyKey?: string,
) =>
  postRoute<T>(path, JSON.stringify(value), 'application/json', idempotencyKey)
