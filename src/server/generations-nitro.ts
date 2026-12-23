// SOURCING: Nitro's lazy server routes and H3 cookie helpers, as ./publish-nitro: on the Worker the harness generation routes answer here, behind the same allowlist, so a memory-limited Worker does not initialise the SSR route tree for an API read.
import { defineHandler } from 'nitro'
import { getCookie, setCookie } from 'nitro/h3'
import { forwardGenerations } from './generations-proxy'

export default defineHandler((event) =>
  forwardGenerations({
    request: event.req,
    cookies: {
      read: (name) => getCookie(event, name),
      write: (name, value, options) => setCookie(event, name, value, options),
    },
  }),
)
