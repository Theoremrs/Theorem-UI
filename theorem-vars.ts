// The theorem-ui Worker's plain variables, in one place for the Worker's config
// (vite.config.ts) and the predeploy authority gate
// (scripts/auth-authority.live.test.ts), so the gate checks what deploys.
//
// The personal Theorem serves the API and is its OAuth issuer; it grants the
// theorem-ui client models:invoke. The sign-in authority is pinned here rather
// than inferred: Theorem's own issuer, read from its OpenID provider document,
// because the RFC 8414 document on the same host names the MCP serving tier's
// authority (WorkOS AuthKit), which did not issue these sessions
// (src/server/theorem-auth.ts).
export const theoremAuthority = 'https://travis-theorem-personal.fly.dev'

export const theoremVars = {
  THEOREM_API_URL: theoremAuthority,
  THEOREM_OAUTH_ISSUER: theoremAuthority,
  THEOREM_OAUTH_DISCOVERY: 'oidc',
  THEOREM_OAUTH_CLIENT_ID: 'theorem-ui',
  THEOREM_OAUTH_RESOURCE: `${theoremAuthority}/mcp`,
  // The iOS app's sign-in callback on theorem.rs (mobile/docs/sign-in.md).
  THEOREM_IOS_APP_IDS: 'K5CTABMVHN.rs.theorem.app',
} as const
