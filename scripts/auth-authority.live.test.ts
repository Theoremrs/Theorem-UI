// SOURCING: oauth4webapi discovery rules (RFC 8414, OpenID Connect Discovery 1.0) and this app's
// own sign-in (src/server/theorem-auth.ts), run against the real authority the Worker is
// configured with in theorem-vars.ts (wired into the Worker by vite.config.ts).
//
// The predeploy authority gate. It signs in the way the deployed Worker would, with the
// deployment's own settings and a throwaway session secret, against the live authority:
//
// 1. The issuer's discovery document, read the way the deployment reads it, names the issuer
//    exactly and offers the authorization code grant with S256 PKCE.
// 2. The app's sign-in redirects to that issuer's authorization endpoint with the client id, the
//    callback on the app's origin, the scopes, the resource and an S256 challenge.
// 3. Cloudflare Access challenges the browser before the private authorization endpoint.
//    This cannot verify GitHub consent or token exchange behind that challenge.
//
// It also records which authority each discovery document names, so a change on the API host
// (the MCP serving tier answering RFC 8414 with WorkOS, say) shows up before a deploy, not after.
// It prints one JSON line per check with hosts and paths only, never a state, challenge,
// verifier, code, cookie or token. Only the network check requires THEOREM_AUTH_LIVE=1.
import { expect, mock, test } from 'bun:test'
import { theoremAuthority, theoremVars } from '../theorem-vars'

const live =
  process.env.THEOREM_AUTH_LIVE === '1' &&
  process.env.THEOREM_AUTH_GATE !== 'skip'
const APP_ORIGIN = process.env.THEOREM_APP_ORIGIN ?? 'https://theorem.rs'

// Where each discovery kind (THEOREM_OAUTH_DISCOVERY) reads the issuer's document.
const DOCUMENT = {
  oidc: '/.well-known/openid-configuration',
  oauth2: '/.well-known/oauth-authorization-server',
} as const

const record = (check: string, detail: Record<string, unknown>) =>
  console.log(JSON.stringify({ gate: 'auth-authority', check, ...detail }))

// The old Fly issuer still passes discovery. A healthy but wrong deployment
// must not be able to replace the pilot on the next Workers Build.
test('the Worker targets the Hostinger pilot and isolates its sessions', () => {
  expect(theoremVars).toMatchObject({
    THEOREM_API_URL: 'https://api.theorem.rs',
    THEOREM_OAUTH_ISSUER: 'https://api.theorem.rs',
    THEOREM_OAUTH_RESOURCE: 'https://api.theorem.rs/mcp',
    THEOREM_SESSION_COOKIE: 'theorem_hostinger_pilot',
  })
})

test.skipIf(!live)(
  'the deployment signs in at the authority it is configured with',
  async () => {
    // Bun's module mocks are process-wide, so this one is made only when the gate runs.
    const jar = new Map<string, string>()
    mock.module('@tanstack/react-start/server', () => ({
      getCookie: (name: string) => jar.get(name),
      setCookie: (name: string, value: string) =>
        value ? jar.set(name, value) : jar.delete(name),
    }))
    for (const [name, value] of Object.entries(theoremVars))
      process.env[name] = value
    delete process.env.THEOREM_OAUTH_SCOPE
    delete process.env.THEOREM_OAUTH_CLIENT_SECRET
    process.env.THEOREM_SESSION_SECRET =
      crypto.randomUUID() + crypto.randomUUID()
    const issuer = theoremVars.THEOREM_OAUTH_ISSUER
    const discovery = theoremVars.THEOREM_OAUTH_DISCOVERY

    // What each discovery document on the API host names.
    for (const path of Object.values(DOCUMENT)) {
      const response = await fetch(`${theoremAuthority}${path}`)
      const named = response.ok
        ? ((await response.json()) as { issuer?: string }).issuer
        : undefined
      record('discovery_document', {
        path,
        status: response.status,
        names: named ? new URL(named).origin : null,
        used: path === DOCUMENT[discovery],
      })
    }

    const used = await fetch(`${issuer}${DOCUMENT[discovery]}`)
    expect(used.status).toBe(200)
    const metadata = (await used.json()) as Record<string, unknown>
    expect(new URL(String(metadata.issuer)).href).toBe(new URL(issuer).href)
    expect(metadata.code_challenge_methods_supported).toContain('S256')
    expect(metadata.response_types_supported).toContain('code')
    expect(metadata.grant_types_supported).toEqual(
      expect.arrayContaining(['authorization_code', 'refresh_token']),
    )
    record('issuer', { issuer: new URL(issuer).origin, matches: true })

    const { signIn } = await import('../src/server/theorem-auth')
    const signedIn = await signIn(
      new Request(`${APP_ORIGIN}/auth/sign-in?returnTo=%2F`),
    )
    const authorize = new URL(
      signedIn.headers.get('location') ?? '',
      APP_ORIGIN,
    )
    record('sign_in', {
      status: signedIn.status,
      to: authorize.origin + authorize.pathname,
    })
    expect(signedIn.status).toBe(302)
    expect(jar.has(theoremVars.THEOREM_SESSION_COOKIE)).toBe(true)
    expect(authorize.origin + authorize.pathname).toBe(
      String(metadata.authorization_endpoint),
    )
    const asked = authorize.searchParams
    expect(asked.get('client_id')).toBe(theoremVars.THEOREM_OAUTH_CLIENT_ID)
    expect(asked.get('redirect_uri')).toBe(`${APP_ORIGIN}/auth/callback`)
    expect(asked.get('scope')).toBe(
      'run:read run:write models:invoke graph:read graph:write agency:approve',
    )
    expect(asked.get('resource')).toBe(theoremVars.THEOREM_OAUTH_RESOURCE)
    expect(asked.get('code_challenge_method')).toBe('S256')

    const handed = await fetch(authorize, { redirect: 'manual' })
    const next = handed.headers.get('location')
    const provider = next ? new URL(next, authorize) : undefined
    record('authorize', {
      status: handed.status,
      to: provider ? provider.origin + provider.pathname : null,
      error: provider?.searchParams.get('error') ?? null,
    })
    expect([302, 303, 307]).toContain(handed.status)
    expect(provider).toBeDefined()
    expect(provider!.protocol).toBe('https:')
    expect(provider!.hostname).toEndWith('.cloudflareaccess.com')
    expect(provider!.pathname).toBe(
      `/cdn-cgi/access/login/${authorize.hostname}`,
    )
    expect(provider!.searchParams.get('error')).toBeNull()
  },
  30_000,
)
