// Local stand-in routes for browser isolation checks. Signing in sets
// HttpOnly session cookies (SameSite=Lax and SameSite=Strict) without CORS
// headers, and every /api request is recorded with whether it carried them.
export function accountServer() {
  const requests = []
  const answer = (req, res, next) => {
    const url = new URL(req.url, 'http://local')
    if (!url.pathname.startsWith('/api/')) return next()
    const signedIn = /(^|; )session(_strict)?=/.test(req.headers.cookie ?? '')
    requests.push({
      path: url.pathname,
      via: url.searchParams.get('via'),
      method: req.method,
      signedIn,
      origin: req.headers.origin ?? null,
    })
    const headers = { 'content-type': 'application/json' }
    if (url.pathname === '/api/probe/login')
      headers['set-cookie'] = [
        'session=person; Path=/; HttpOnly; SameSite=Lax',
        'session_strict=person; Path=/; HttpOnly; SameSite=Strict',
      ]
    res.writeHead(200, headers)
    res.end(
      JSON.stringify({
        who: signedIn ? 'SIGNED-IN' : 'anonymous',
        csrfToken: 'probe-token',
        state: 'queued',
        id: 'job-1',
      }),
    )
  }
  const serve = (server) => {
    server.middlewares.use(answer)
    server.httpServer?.on('upgrade', (req) => {
      const url = new URL(req.url, 'http://local')
      if (url.pathname.startsWith('/api/'))
        requests.push({
          path: url.pathname,
          via: url.searchParams.get('via'),
          method: 'UPGRADE',
          signedIn: /(^|; )session(_strict)?=/.test(req.headers.cookie ?? ''),
          origin: req.headers.origin ?? null,
        })
    })
  }
  return {
    requests,
    plugin: {
      name: 'theorem:e2e-account',
      configureServer: serve,
      configurePreviewServer: serve,
    },
  }
}
