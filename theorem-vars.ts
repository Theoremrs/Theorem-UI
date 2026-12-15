// The theorem-ui Worker's plain variables, in one place for the Worker's config
// (vite.config.ts) and the predeploy authority gate
// (scripts/auth-authority.live.test.ts), so the gate checks what deploys.
//
// The Hostinger pilot serves both the API and its OpenID discovery document.
// /mcp identifies the OAuth audience, not a separate sign-in authority.
export const theoremAuthority = 'https://api.theorem.rs'

export const theoremVars = {
  THEOREM_API_URL: theoremAuthority,
  THEOREM_OAUTH_ISSUER: theoremAuthority,
  THEOREM_OAUTH_DISCOVERY: 'oidc',
  THEOREM_OAUTH_CLIENT_ID: 'theorem-ui',
  THEOREM_OAUTH_RESOURCE: `${theoremAuthority}/mcp`,
  // The UI origin hasn't changed. Keep the old Fly sessions out of the pilot.
  THEOREM_SESSION_COOKIE: 'theorem_hostinger_pilot',
  // The iOS app's sign-in callback on theorem.rs (mobile/docs/sign-in.md).
  THEOREM_IOS_APP_IDS: 'K5CTABMVHN.rs.theorem.app',
} as const
