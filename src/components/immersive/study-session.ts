import { bootstrap, mutate } from '@/lib/theorem/client'
import type { StateCollections } from '@/lib/blocks/bridge'

export type Dimensions = Record<string, number | boolean>
type Stored = {
  version: string
  snapshot: { study: unknown; flange: Dimensions | null }
  projectId?: string
  threadId?: string
  discussions?: { threadId: string; title: string; readOnly: boolean }[]
}
type Status =
  'On this device' | 'Saving…' | 'Saved' | 'Save failed' | 'Restore failed'
const sessionUrl = '/api/guest/v1/session'
const endpoint = '/api/chat/v1/study'

// Keep and Send may arrive together. Across tabs, the second request carries
// the cookie established by the first. The session owner resumes that guest.
export function admitGuest() {
  const post = () =>
    fetch(sessionUrl, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    })
  return navigator.locks?.request('theorem-guest-admission', post) ?? post()
}

const transport = {
  request: (url: string, init: RequestInit) => fetch(url, init),
  admit: admitGuest,
  async identify() {
    const { principalId, tenantId } = await bootstrap(true)
    return { principalId, tenantId }
  },
  mutate,
}

// One instance per mounted, pinned publication. Only the journal and validated
// part values cross this boundary. Transient drafts and URLs are never saved.
export class StudySession {
  private version: string | null = null
  private identity: Record<string, string> | undefined
  private values: Dimensions | null = null
  private pending: Promise<void> | undefined
  private timeout?: ReturnType<typeof setTimeout>
  private listeners = new Set<() => void>()
  private status: Status = 'On this device'
  private active = true
  private failedRestore = false
  private readonly headers: Record<string, string>
  private unwatch?: () => void
  private latest = ''
  private change = 0
  private solving?: Promise<void>
  account = false
  restored?: Stored
  constructor(
    slug: string,
    revision: string,
    private state: StateCollections,
    private io = transport,
  ) {
    this.headers = {
      'X-Theorem-Publication': slug,
      'X-Theorem-Study-Revision': revision,
    }
  }
  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }
  snapshot = () => this.status
  private report(status: Status) {
    this.status = status
    this.listeners.forEach((fn) => fn())
  }
  private async identify(guestOnly = false) {
    const session = await this.io.identify()
    const account = !session.principalId.startsWith('guest:')
    if (account && guestOnly) throw Error('Identity changed. Reopen the study.')
    this.account = account
    this.identity = {
      'X-Theorem-Expected-Tenant': session.tenantId,
      'X-Theorem-Expected-Principal': session.principalId,
    }
  }
  private async read(): Promise<Stored | null> {
    const result = await this.io.request(endpoint, {
      headers: { ...this.headers, ...this.identity },
      cache: 'no-store',
    })
    if (!result.ok) throw Error('Could not open this study')
    return result.json()
  }
  async open() {
    try {
      const status = await this.io.request(sessionUrl, { cache: 'no-store' })
      if (!status.ok) throw Error('Session unavailable')
      const session = await status.json()
      if (!this.active) return
      if (session.guest || session.signedIn) {
        await this.identify(Boolean(session.guest))
        const result = await this.read()
        if (!this.active) return
        if (result) {
          this.restored = result
          this.version = result.version
          this.values = result.snapshot.flange
          await this.state.set('landing', 'study', result.snapshot.study)
          this.report('Saved')
        }
      }
      this.latest = JSON.stringify(this.state.snapshot('landing').study)
      this.unwatch = this.state.subscribe('landing', (data) => {
        const next = JSON.stringify(data.study)
        if (next === this.latest) return
        const initialized = this.latest !== undefined
        this.latest = next
        // The App announces its initial inputs once, even before the visitor edits.
        if (initialized) this.changed()
      })
    } catch {
      this.failedRestore = true
      this.report('Restore failed')
    }
  }
  // A blur can commit a dimension just before Keep receives a click.
  // Wait for the latest full solve, including any replacement of a quick solve.
  holdPart() {
    let release!: () => void
    const task = new Promise<void>((resolve) => {
      release = resolve
    })
    this.solving = task
    return () => {
      if (this.solving === task) this.solving = undefined
      release()
    }
  }
  dimensions() {
    return this.values
  }
  commitPart(values: Dimensions | null) {
    if (JSON.stringify(values) === JSON.stringify(this.values)) return
    this.values = values
    this.changed()
  }
  private changed() {
    if (!this.active || this.failedRestore) return
    this.change++
    this.report('On this device')
    clearTimeout(this.timeout)
    if (this.identity)
      this.timeout = setTimeout(() => void this.save().catch(() => {}), 450)
  }
  async admitted() {
    if (!this.identity) await this.identify(true)
    await this.save()
  }
  save = async () => {
    if (this.failedRestore || !this.active)
      throw Error('Restore is unavailable')
    clearTimeout(this.timeout)
    if (this.pending) return this.pending
    this.pending = this.flush()
      .catch((error) => {
        this.report('Save failed')
        throw error
      })
      .finally(() => {
        this.pending = undefined
      })
    return this.pending
  }
  private async flush() {
    this.report('Saving…')
    if (!this.identity) {
      const response = await this.io.admit()
      if (!response.ok || !(await response.json()).guest)
        throw Error('Admission failed')
      await this.identify(true)
    }
    while (this.active) {
      if (this.solving) {
        await this.solving
        continue
      }
      clearTimeout(this.timeout)
      const change = this.change
      const study = this.state.snapshot('landing').study
      if (!study) throw Error('Study is still loading')
      const body = JSON.stringify({
        expected: this.version,
        snapshot: { study, flange: this.values },
      })
      const saved = await this.io.mutate(async (headers) => {
        const result = await this.io.request(endpoint, {
          method: 'POST',
          headers: {
            ...headers,
            ...this.headers,
            ...this.identity,
            'Content-Type': 'application/json',
          },
          body,
        })
        if (!result.ok) throw Error('Save refused')
        return result.json() as Promise<Stored>
      })
      const readback = await this.read()
      if (!readback || readback.version !== saved.version)
        throw Error('Readback did not match')
      this.version = readback.version
      if (change === this.change && !this.solving) {
        this.report('Saved')
        return
      }
    }
    throw Error('Study closed')
  }
  dispose() {
    this.active = false
    clearTimeout(this.timeout)
    this.unwatch?.()
    this.listeners.clear()
  }
}
