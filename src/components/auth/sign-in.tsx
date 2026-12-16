// SOURCING: coss ui Form, existing Base UI Button and theme tokens; @tanstack/react-query useMutation for ending a refused Neon session.
import { useMutation } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { Form } from '@/components/ui/form'
import { Button } from '@/components/ui/button'
import {
  safeReturnTo,
  signInFailureMessage,
} from '@/lib/theorem/auth-navigation'
import { endNeonSession, useSignInOptions } from '@/lib/theorem/sign-in'
import type { SignInOptions } from '@/server/theorem-auth'

export function SignIn({
  failure,
  returnTo = '/',
  options: given,
}: {
  failure?: string
  returnTo?: string
  /** The ways in; fetched here when the page did not load them. */
  options?: SignInOptions
}) {
  const fetched = useSignInOptions(!given)
  const options = given ?? fetched
  const back = safeReturnTo(returnTo)
  const [guest, setGuest] = useState<
    'checking' | 'active' | 'busy' | 'none' | 'unavailable'
  >('checking')
  useEffect(() => {
    const controller = new AbortController()
    const check = async () => {
      try {
        const r = await fetch('/api/guest/v1/session', {
          cache: 'no-store',
          signal: controller.signal,
        })
        const body = await r.json()
        if (!controller.signal.aborted)
          setGuest(
            !r.ok
              ? 'unavailable'
              : body.guest
                ? body.guest.budget.heldMicros > 0
                  ? 'busy'
                  : 'active'
                : 'none',
          )
      } catch {
        if (!controller.signal.aborted) setGuest('unavailable')
      }
    }
    void check()
    const timer =
      guest === 'busy' ? setInterval(() => void check(), 3000) : undefined
    return () => {
      controller.abort()
      clearInterval(timer)
    }
  }, [guest === 'busy'])
  // A refused email account is still signed in to Neon in this browser, and
  // Neon would hand it straight back on the next try. End that session first,
  // so the next try asks which account.
  const forget = useMutation({ mutationFn: endNeonSession })
  const { mutate: forgetMutate, status: forgetStatus } = forget
  useEffect(() => {
    if (failure === 'access_denied' && forgetStatus === 'idle') forgetMutate()
  }, [failure, forgetMutate, forgetStatus])
  return (
    <main className="flex min-h-dvh items-center justify-center bg-background px-6 py-12 text-foreground">
      <section aria-labelledby="sign-in-heading" className="w-full max-w-sm">
        <a href="/" className="font-heading text-xl font-semibold">
          Theorem
        </a>
        <h1
          id="sign-in-heading"
          className="mt-12 font-heading text-3xl font-medium"
        >
          Your work, continued.
        </h1>
        <p className="mt-3 text-sm leading-6 text-ink-muted">
          Sign in to open your projects and pick up your conversations.
        </p>
        {failure && (
          <div
            role="alert"
            className="mt-6 rounded-lg border border-border bg-muted p-4 text-sm leading-6"
          >
            <p className="font-medium">
              {failure === 'claim_pending'
                ? 'You’re signed in. Your study hasn’t transferred yet.'
                : 'Sign-in didn’t finish'}
            </p>
            <p className="mt-1 text-ink-muted">
              {signInFailureMessage(failure)}
            </p>
          </div>
        )}
        <Form
          action="/auth/sign-in"
          method="get"
          className="mt-8 flex flex-col gap-3"
        >
          <input
            type="hidden"
            name="returnTo"
            value={guest === 'active' && back === '/' ? '/p/join' : back}
          />
          {guest === 'active' && (
            <div className="space-y-3 text-sm">
              <p>
                Sign in to keep your guest conversations, linked branches and
                saved study, including any saved flange edits, in the account
                you choose.
              </p>
              <input type="hidden" name="claim" value="transfer" />
              <a
                className="block underline"
                href={back === '/' ? '/p/join' : back}
              >
                Keep working as a guest
              </a>
            </div>
          )}
          {guest === 'busy' && (
            <p role="status">
              A guest response is still running. You can sign in when it
              finishes.{' '}
              <a className="underline" href={back === '/' ? '/p/join' : back}>
                Return to your work
              </a>
            </p>
          )}
          {guest === 'unavailable' && (
            <p role="status" className="text-sm">
              Guest work is unavailable. Signing in now will only open your
              account.
            </p>
          )}
          {!options && (
            <p className="text-sm text-ink-muted" aria-live="polite">
              One moment…
            </p>
          )}
          {options?.providers.map((provider, index) => (
            <Button
              key={provider.id}
              type="submit"
              name="identity_provider"
              value={provider.id}
              size="lg"
              variant={index === 0 ? 'default' : 'outline'}
              className="w-full"
              disabled={
                forget.isPending || guest === 'checking' || guest === 'busy'
              }
            >
              Continue with {provider.name}
            </Button>
          ))}
          {options?.providers.length === 0 && (
            // The issuer asks how on its own page, so there is nothing to pick.
            <Button
              type="submit"
              size="lg"
              className="w-full"
              disabled={
                forget.isPending || guest === 'checking' || guest === 'busy'
              }
            >
              Continue to sign in
            </Button>
          )}
          <p className="text-xs leading-5 text-ink-muted">
            You’ll sign in there and come back here.
          </p>
        </Form>
        {options?.codeSignIn && guest === 'none' && (
          <div className="mt-12 border-t border-border pt-5 text-xs leading-5 text-ink-muted">
            <p>
              Can’t sign in in this browser, such as an agent’s browser?{' '}
              <a
                href={`/login/code?${new URLSearchParams({ returnTo: back })}`}
                className="text-link underline underline-offset-4"
              >
                Sign in with a code
              </a>{' '}
              and approve it from a browser where you can.
            </p>
          </div>
        )}
      </section>
    </main>
  )
}
