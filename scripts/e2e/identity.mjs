// SOURCING: oidc-provider (panva), with its own development login page. Theorem's issuer takes any OpenID provider, so this stands where GitHub does in production and the rest of the sign-in path is the real one.
//
// Local only. The development login accepts any name and password, which is
// why this binds to loopback and is never deployed.
import Provider, { interactionPolicy } from 'oidc-provider'
import { IDENTITY, IDENTITY_PORT } from './config.mjs'

// Every sign-in shows the login form, so signing out of Theorem and back in can
// change account; a remembered session here would sign the last name straight back in.
const policy = interactionPolicy.base()
policy.get('login').checks.add(
  new interactionPolicy.Check('pick_account', 'Pick the account to sign in as', (ctx) =>
    ctx.oidc.result?.login
      ? interactionPolicy.Check.NO_NEED_TO_PROMPT
      : interactionPolicy.Check.REQUEST_PROMPT,
  ),
)

const identity = new Provider(IDENTITY, {
  interactions: { policy },
  clients: [
    {
      client_id: process.env.E2E_IDENTITY_CLIENT_ID,
      client_secret: process.env.E2E_IDENTITY_CLIENT_SECRET,
      redirect_uris: [process.env.E2E_ISSUER_CALLBACK],
      grant_types: ['authorization_code'],
      response_types: ['code'],
    },
  ],
  cookies: { keys: [process.env.E2E_IDENTITY_COOKIE_KEY] },
  features: { devInteractions: { enabled: true } },
  // Theorem's issuer sends a client secret upstream rather than PKCE.
  pkce: { required: () => false },
  claims: {
    openid: ['sub'],
    profile: ['preferred_username', 'name'],
    email: ['email'],
  },
  findAccount: (_context, id) => ({
    accountId: id,
    claims: () => ({
      sub: id,
      preferred_username: id,
      name: id,
      email: `${id}@e2e.test`,
    }),
  }),
})

identity.listen(IDENTITY_PORT, '127.0.0.1')
