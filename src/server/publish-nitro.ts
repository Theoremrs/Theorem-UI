// SOURCING: Nitro's lazy server routes and H3 cookie helpers, as ./files-proxy: on the Worker the publishing routes answer here instead of through the SSR route tree, which a memory-limited Worker should not initialise for an API read.
import { defineHandler } from 'nitro'
import { getCookie, setCookie } from 'nitro/h3'
import { proxyToTheorem } from './theorem-proxy'
import { isPublicRead, publicRead } from './publish-proxy'

export default defineHandler((event) =>
  isPublicRead(event.req)
    ? publicRead(event.req)
    : proxyToTheorem(event.req, {
        read: (name) => getCookie(event, name),
        write: (name, value, options) => setCookie(event, name, value, options),
      }),
)
