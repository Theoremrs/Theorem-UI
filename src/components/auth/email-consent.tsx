// SOURCING: @neon/auth client (src/lib/theorem/neon-auth.ts) for the client lookup and the consent call, @tanstack/react-query, existing Base UI Button, VisibleText, useAllowSettle, and theme tokens.
import { useMutation, useQuery } from '@tanstack/react-query'
import { useLocation } from '@tanstack/react-router'
import { Button } from '@/components/ui/button'
import { useAllowSettle } from '@/components/ui/use-allow-settle'
import { VisibleText } from '@/components/ui/visible-text'
import { hasAuthorizationQuery, neonAuth } from '@/lib/theorem/neon-auth'
import { visibleText } from '@/lib/theorem/visible-text'
import { describeConsentRedirect } from './consent-redirect'

/**
 * Neon Auth's consent page for Theorem. Theorem's issuer is registered at
 * Neon to skip consent, so a person reaches this page only for a client that
 * is not; it says which client asks and lets them allow or refuse it.
 */
export function EmailConsent() {
  // The signed query exactly as Neon sent it.
  const search = useLocation({ select: (location) => location.searchStr })
  const query = new URLSearchParams(search)
  const clientId = query.get('client_id')
  const authorizing = hasAuthorizationQuery(search) && Boolean(clientId)

  const client = useQuery({
    queryKey: ['neon-auth', 'client', clientId],
    queryFn: async () => {
      const auth = await neonAuth()
      const { data, error } = await auth.oauth2.publicClient({
        query: { client_id: clientId! },
      })
      if (error) throw new Error(error.message ?? 'client lookup failed')
      return data
    },
    enabled: authorizing,
    retry: false,
  })
  const answer = useMutation({
    mutationFn: async (accept: boolean) => {
      const auth = await neonAuth()
      const { error } = await auth.oauth2.consent({ accept })
      if (error) throw new Error(error.message ?? 'consent failed')
    },
  })
  // Blank ASCII whitespace falls back to the identifier, while a name made of
  // hidden characters is kept so its character codes stay spelled out.
  const rawClientName = client.data?.client_name
  const clientName =
    rawClientName && visibleText(rawClientName).trim()
      ? rawClientName
      : undefined
  const host = (() => {
    try {
      return client.data?.client_uri
        ? new URL(client.data.client_uri).host
        : undefined
    } catch {
      return undefined
    }
  })()
  const redirectState = describeConsentRedirect(query.getAll('redirect_uri'))
  const scopes = (query.get('scope') ?? '').split(' ').filter(Boolean)
  const busy = answer.isPending || answer.isSuccess
  const loadingClient = authorizing && client.isPending
  // Keep already-loaded details if a later background refetch fails transiently.
  const lookupFailed = authorizing && !client.isPending && !client.data
  const settleFingerprint = JSON.stringify([
    clientId ?? '',
    clientName ?? null,
    host ?? null,
    redirectState,
    lookupFailed,
    scopes,
  ])
  const { allowButtonProps } = useAllowSettle(
    authorizing && !loadingClient && !busy,
    settleFingerprint,
  )

  return (
    <main className="flex min-h-dvh items-center justify-center bg-background px-6 py-12 text-foreground">
      <section aria-labelledby="consent-heading" className="w-full max-w-sm">
        <a href="/" className="font-heading text-xl font-semibold">
          Theorem
        </a>
        <h1
          id="consent-heading"
          className="mt-12 font-heading text-3xl font-medium"
        >
          Allow access?
        </h1>
        {!authorizing ? (
          <p className="mt-3 text-sm leading-6 text-ink-muted">
            Nothing is waiting for your approval. Start from the{' '}
            <a href="/login" className="text-link underline underline-offset-4">
              sign-in page
            </a>
            .
          </p>
        ) : (
          <>
            {loadingClient ? (
              <p
                role="status"
                className="mt-3 text-sm leading-6 text-ink-muted"
              >
                Loading details for app identifier{' '}
                <span className="font-medium break-all text-foreground">
                  <VisibleText text={clientId!} />
                </span>
                …
              </p>
            ) : lookupFailed ? (
              <div className="mt-3 space-y-2 text-sm leading-6 text-ink-muted">
                <p>
                  App identifier{' '}
                  <span className="font-medium break-all text-foreground">
                    <VisibleText text={clientId!} />
                  </span>{' '}
                  wants to use your account.
                </p>
                <p role="status">
                  Theorem could not load this app’s registered name or website,
                  so both are unknown. Allow it only if you recognize this
                  identifier and started this yourself.
                </p>
              </div>
            ) : (
              <div className="mt-3 space-y-2 text-sm leading-6 text-ink-muted">
                <p>
                  <span className="font-medium break-words whitespace-pre-wrap text-foreground">
                    <VisibleText text={clientName ?? clientId!} />
                  </span>
                  {host && (
                    <>
                      {' '}
                      (
                      <span className="break-all">
                        <VisibleText text={host} />
                      </span>
                      )
                    </>
                  )}{' '}
                  wants to use your account. Allow it only if you started this
                  yourself.
                </p>
                {(!clientName || !host) && (
                  <p role="status">
                    {!clientName && !host
                      ? 'This app did not provide a registered name or website.'
                      : !clientName
                        ? 'This app did not provide a registered name; its identifier is shown above.'
                        : 'This app did not provide a valid website address.'}
                  </p>
                )}
              </div>
            )}
            <p className="mt-3 text-sm leading-6 text-ink-muted">
              {redirectState.kind === 'https' ? (
                <>
                  This request asks to send access to{' '}
                  <span className="font-medium break-all text-foreground">
                    <VisibleText text={redirectState.address} />
                  </span>
                  .
                </>
              ) : redirectState.kind === 'http-loopback' ? (
                <>
                  This request asks to send access to an app on this computer (
                  <span className="font-medium break-all text-foreground">
                    <VisibleText text={redirectState.address} />
                  </span>
                  ).
                </>
              ) : redirectState.kind === 'http-insecure' ? (
                <>
                  This request asks to send access to{' '}
                  <span className="font-medium break-all text-foreground">
                    <VisibleText text={redirectState.address} />
                  </span>{' '}
                  (the connection is not encrypted).
                </>
              ) : redirectState.kind === 'app' ? (
                <>
                  This request asks to send access to an app on this device (
                  <span className="font-medium break-all text-foreground">
                    <VisibleText text={redirectState.address} />
                  </span>
                  ).
                </>
              ) : redirectState.kind === 'missing' ? (
                'This request does not include a redirect address, so where it asks to send access is unknown.'
              ) : (
                'This request’s redirect address could not be read, so where it asks to send access is unknown.'
              )}
            </p>
            {scopes.length > 0 && (
              <div className="mt-4">
                <p className="text-xs font-medium text-ink-muted">
                  Requested permissions
                </p>
                <ul
                  aria-label="Requested permissions"
                  className="mt-1.5 flex flex-wrap gap-1.5"
                >
                  {scopes.map((scope, index) => (
                    <li
                      key={`${scope}:${index}`}
                      className="rounded border border-separator bg-raised px-2 py-0.5 font-mono text-xs break-all text-foreground"
                    >
                      <VisibleText text={scope} />
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {answer.isError && (
              <p role="alert" className="mt-6 text-sm leading-6">
                That didn’t go through. This request may have expired; start
                again from where you signed in.
              </p>
            )}
            <div className="mt-8 flex gap-3">
              <Button
                size="lg"
                className="flex-1"
                {...allowButtonProps(
                  () => answer.mutate(true),
                  busy || loadingClient,
                )}
              >
                Allow
              </Button>
              <Button
                size="lg"
                variant="outline"
                className="flex-1"
                disabled={busy}
                onClick={() => answer.mutate(false)}
              >
                Refuse
              </Button>
            </div>
          </>
        )}
      </section>
    </main>
  )
}
