// SOURCING: the app's /login route, which brings the person back to this screen
export const signInHref = `/login?returnTo=${encodeURIComponent('/settings/filing-rules')}`

export const SignInAgain = () => (
  <a href={signInHref} className="underline underline-offset-2">
    Sign in again
  </a>
)
