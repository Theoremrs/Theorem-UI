// SOURCING: the app's /login route, which brings the person back to this screen, and lib/theorem/sign-in's answer to whether people sign in here
import { useSignInConfigured } from '@/lib/theorem/sign-in'

export const signInHref = `/login?returnTo=${encodeURIComponent('/settings/filing-rules')}`

export const SignInAgain = () => (
  <a href={signInHref} className="underline underline-offset-2">
    Sign in again
  </a>
)

/** What follows a refusal, where people sign in and where they cannot. */
export function AfterRefusal() {
  return useSignInConfigured() ? (
    <>
      Sign in again, then try again. <SignInAgain />
    </>
  ) : (
    <>This deployment has no sign-in, and Theorem refused this without one.</>
  )
}
