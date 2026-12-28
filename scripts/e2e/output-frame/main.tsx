import '@/styles.css'
import { useEffect, useMemo, useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { TheoremContextReference } from '@theoremharness/sdk'
import { readArtifact } from '@/components/artifacts/artifact-model'
import { ArtifactView } from '@/components/artifacts/artifact-renderers'
import { OutputFrameHostProvider } from '@/components/artifacts/output-frame-context'
import { digestBytes } from '@/lib/blocks/artifact-runtime/digest'
import {
  AFM_MEDIA_TYPE,
  PAGES_ANYWIDGET_MEDIA_TYPE,
  PAGES_MODULE_VIEW_MEDIA_TYPE,
} from '@/lib/output-frame/spec'
import { createOutputSourceCache } from '@/lib/output-frame/source-resolver'
import type { TheoremSourceOwners } from '@/lib/output-frame/source-resolver'
import type { WorkspaceClient, WorkspaceEvent } from '@/lib/workspace/types'

const enc = new TextEncoder()

function createE2eWorkspace(
  workspaceId: string,
  initial: Record<string, string>,
) {
  const files = new Map<string, Uint8Array>()
  const listeners = new Set<(event: WorkspaceEvent) => void>()

  for (const [k, v] of Object.entries(initial)) {
    files.set(k, enc.encode(v))
  }

  const hashHex = async (bytes: Uint8Array) =>
    (await digestBytes(bytes)).slice('sha256:'.length)

  const client = {
    workspace: {
      id: workspaceId,
      name: 'E2E Workspace',
      path: '/e2e',
      trusted: true,
      policy: 'LocalOnly' as const,
    },
    async read(filePath: string) {
      const bytes = files.get(filePath)
      if (!bytes) throw new Error(`ENOENT: ${filePath}`)
      return { bytes: new Uint8Array(bytes), hash: await hashHex(bytes) }
    },
    async write(filePath: string, data: string | Uint8Array) {
      const bytes =
        typeof data === 'string' ? enc.encode(data) : new Uint8Array(data)
      files.set(filePath, bytes)
      const hash = await hashHex(bytes)
      const event: WorkspaceEvent = {
        type: 'changed',
        entry: {
          id: `vf_${filePath}`,
          path: filePath,
          kind: 'file',
          size: bytes.byteLength,
          mtimeMs: Date.now(),
        },
        hash,
        origin: 'app',
      }
      for (const fn of listeners) fn(event)
      return { hash }
    },
    async remove(filePath: string) {
      files.delete(filePath)
      const event: WorkspaceEvent = {
        type: 'deleted',
        id: `vf_${filePath}`,
        path: filePath,
        origin: 'app',
      }
      for (const fn of listeners) fn(event)
    },
    subscribe(listener: (event: WorkspaceEvent) => void) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  } as unknown as WorkspaceClient

  return client
}

const AFM_WIDGET_ESM = `
export default {
  render({ model, el, host }) {
    const root = document.createElement('div');
    root.className = 'afm-card';

    const countEl = document.createElement('div');
    countEl.id = 'count-val';
    const renderCount = () => {
      countEl.textContent = 'count:' + String(model.get('count') ?? 0);
    };
    renderCount();
    model.on('change:count', renderCount);

    const incBtn = document.createElement('button');
    incBtn.id = 'inc-btn';
    incBtn.type = 'button';
    incBtn.textContent = 'Increment';
    incBtn.addEventListener('click', () => {
      model.set('count', Number(model.get('count') ?? 0) + 1);
      model.save_changes();
    });

    const sendBtn = document.createElement('button');
    sendBtn.id = 'probe-send';
    sendBtn.type = 'button';
    sendBtn.textContent = 'Probe send()';
    const sendResult = document.createElement('div');
    sendResult.id = 'send-result';
    sendBtn.addEventListener('click', () => {
      try {
        model.send({ ping: 1 });
        sendResult.textContent = 'unexpected-ok';
      } catch (err) {
        sendResult.textContent = 'blocked:' + (err && err.message ? err.message : String(err));
      }
    });

    const secBtn = document.createElement('button');
    secBtn.id = 'probe-security';
    secBtn.type = 'button';
    secBtn.textContent = 'Probe Isolation';
    const secResult = document.createElement('pre');
    secResult.id = 'sec-result';
    secBtn.addEventListener('click', async () => {
      const report = {
        origin: window.origin,
        parentDomBlocked: false,
        storageBlocked: false,
        fetchBlocked: false,
      };
      try {
        void window.parent.document.title;
      } catch {
        report.parentDomBlocked = true;
      }
      try {
        window.localStorage.getItem('theorem');
      } catch {
        report.storageBlocked = true;
      }
      try {
        const probeUrl = model.get('probeUrl');
        await fetch(String(probeUrl));
      } catch {
        report.fetchBlocked = true;
      }
      secResult.textContent = JSON.stringify(report);
    });

    const themeEl = document.createElement('div');
    themeEl.id = 'theme-val';
    const updateTheme = (ctx) => {
      themeEl.textContent = 'theme:' + ctx.theme;
    };
    updateTheme(host.getContext());
    const unsub = host.onContextChange(updateTheme);

    root.append(countEl, incBtn, sendBtn, sendResult, secBtn, secResult, themeEl);
    el.append(root);
    return () => unsub();
  },
};
`

const AFM_WIDGET_CSS = `
.afm-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px;
  background: var(--background);
  color: var(--foreground);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  font-family: var(--output-ui-font, system-ui, sans-serif);
}
button {
  padding: 4px 10px;
  border: 1px solid var(--border);
  background: var(--card);
  color: var(--foreground);
  border-radius: 6px;
  cursor: pointer;
}
`

const TELEMETRY_WIDGET_ESM = `
export default {
  render({ model, el }) {
    const out = document.createElement('div');
    out.id = 'telemetry-readout';
    const draw = () => {
      const dv = model.get('series');
      if (!dv) {
        out.textContent = 'empty';
        return;
      }
      const bytes = new Uint8Array(dv.buffer, dv.byteOffset, dv.byteLength);
      const parsed = JSON.parse(new TextDecoder().decode(bytes));
      out.textContent = parsed.region + ':' + String(parsed.value);
    };
    draw();
    model.on('change:series', draw);
    el.append(out);
  },
};
`

const RELOAD_WIDGET_V1 = `
export default {
  render({ el }) {
    const node = document.createElement('div');
    node.id = 'code-ver';
    node.textContent = 'code:v1';
    el.append(node);
  },
};
`

const RELOAD_WIDGET_V2 = `
export default {
  render({ el }) {
    const node = document.createElement('div');
    node.id = 'code-ver';
    node.textContent = 'code:v2';
    el.append(node);
  },
};
`

const MODULE_VIEW_ESM = `
import telemetry from 'data/telemetry';
export default {
  async render({ model, el }) {
    const out = document.createElement('div');
    out.id = 'module-readout';
    const draw = async (file) => {
      const parsed = await file.json();
      out.textContent = 'mod:' + parsed.region + ':' + String(parsed.value);
    };
    await draw(telemetry);
    model.on('change:telemetry', () => {
      void draw(model.get('telemetry'));
    });
    el.append(out);
  },
};
`

const LIVE_COMM_WIDGET_ESM = `
export default {
  render({ model, el, host }) {
    const root = document.createElement('div');
    root.className = 'afm-card';

    const stateEl = document.createElement('div');
    stateEl.id = 'live-state';
    const drawState = () => {
      stateEl.textContent =
        'count:' + String(model.get('count') ?? 0) +
        '/doubled:' + String(model.get('doubled') ?? 0);
    };
    drawState();
    model.on('change:count', drawState);
    model.on('change:doubled', drawState);

    const incBtn = document.createElement('button');
    incBtn.id = 'live-inc-btn';
    incBtn.type = 'button';
    incBtn.textContent = 'Set count=11 + save_changes()';
    const errEl = document.createElement('div');
    errEl.id = 'live-err';
    incBtn.addEventListener('click', () => {
      try {
        model.set('count', 11);
        model.save_changes();
      } catch (err) {
        errEl.textContent = 'err:' + (err && err.message ? err.message : String(err));
      }
    });

    const binBtn = document.createElement('button');
    binBtn.id = 'live-send-binary';
    binBtn.type = 'button';
    binBtn.textContent = 'Send binary custom msg';
    const customEl = document.createElement('div');
    customEl.id = 'live-custom';
    model.on('msg:custom', (msg, bufs) => {
      const dv = bufs && bufs[0];
      const arr = dv ? Array.from(new Uint8Array(dv.buffer, dv.byteOffset, dv.byteLength)) : [];
      customEl.textContent = JSON.stringify({ msg, bytes: arr });
    });
    binBtn.addEventListener('click', () => {
      try {
        model.send({ op: 'sum' }, undefined, [new Uint8Array([10, 20, 30])]);
      } catch (err) {
        errEl.textContent = 'err:' + (err && err.message ? err.message : String(err));
      }
    });

    const themeEl = document.createElement('div');
    themeEl.id = 'live-theme';
    const drawTheme = (ctx) => {
      themeEl.textContent = 'theme:' + ctx.theme;
    };
    drawTheme(host.getContext());
    const unsub = host.onContextChange(drawTheme);

    root.append(stateEl, incBtn, binBtn, customEl, errEl, themeEl);
    el.append(root);
    return () => unsub();
  },
};
`

const INITIAL_TELEMETRY = JSON.stringify({ region: 'west', value: 100 })

const DOC_ARTIFACT = readArtifact({
  artifactId: 'intro-doc',
  artifactRevision: '1',
  artifactKind: 'document',
  rendererId: 'theorem-document',
  lifecycle: 'ready',
  patchSequence: 1,
  payload: {
    title: 'Initial lightweight document',
    content: 'No output-frame runtime should be loaded yet.',
    language: 'markdown',
  },
})!

interface BuiltFixtures {
  afmArtifact: NonNullable<ReturnType<typeof readArtifact>>
  followArtifact: NonNullable<ReturnType<typeof readArtifact>>
  pinArtifact: NonNullable<ReturnType<typeof readArtifact>>
  tamperedArtifact: NonNullable<ReturnType<typeof readArtifact>>
  unauthorizedArtifact: NonNullable<ReturnType<typeof readArtifact>>
  wrongScopeArtifact: NonNullable<ReturnType<typeof readArtifact>>
  oversizedArtifact: NonNullable<ReturnType<typeof readArtifact>>
  unpinnedCodeArtifact: NonNullable<ReturnType<typeof readArtifact>>
  codeReloadArtifact: NonNullable<ReturnType<typeof readArtifact>>
  moduleViewArtifact: NonNullable<ReturnType<typeof readArtifact>>
  liveCommArtifact: NonNullable<ReturnType<typeof readArtifact>>
}

function App() {
  const [opened, setOpened] = useState(false)
  const [showFollow, setShowFollow] = useState(true)
  const [fixtures, setFixtures] = useState<BuiltFixtures | null>(null)
  const [askedRefs, setAskedRefs] = useState<Array<TheoremContextReference>>([])

  const workspace = useMemo(
    () =>
      createE2eWorkspace('ws_e2e', {
        'data/telemetry.json': INITIAL_TELEMETRY,
        'data/secret.json': '{"secret":true}',
        'data/huge.json': 'x'.repeat(8192),
        'widgets/reload.js': RELOAD_WIDGET_V1,
      }),
    [],
  )

  const owners = useMemo<TheoremSourceOwners>(
    () => ({
      scopeKey: 'e2e:ws_e2e',
      workspace,
      cache: createOutputSourceCache(),
      maxAssetBytes: 4096,
      authorize: (binding) => {
        if (
          binding.kind === 'workspace-file' &&
          binding.path === 'data/secret.json'
        ) {
          return false
        }
        return true
      },
    }),
    [workspace],
  )

  useEffect(() => {
    void (async () => {
      const afmEsmDigest = await digestBytes(enc.encode(AFM_WIDGET_ESM))
      const afmCssDigest = await digestBytes(enc.encode(AFM_WIDGET_CSS))
      const telemetryEsmDigest = await digestBytes(
        enc.encode(TELEMETRY_WIDGET_ESM),
      )
      const moduleViewDigest = await digestBytes(enc.encode(MODULE_VIEW_ESM))
      const liveCommEsmDigest = await digestBytes(
        enc.encode(LIVE_COMM_WIDGET_ESM),
      )
      const sessionResp = await fetch(
        '/api/artifacts/v1/notebooks/nb-e2e/sessions/sess-e2e',
      )
      const sessionJson = (await sessionResp.json()) as {
        leaseEpoch: number
        comms: Record<string, { commId: string; state: Record<string, unknown> }>
      }
      const firstComm = Object.values(sessionJson.comms)[0]!
      const telemetryHash = (
        await digestBytes(enc.encode(INITIAL_TELEMETRY))
      ).slice('sha256:'.length)

      const makeArt = (
        id: string,
        title: string,
        kind: string,
        language: string,
        spec: unknown,
        runId?: string,
      ) =>
        readArtifact({
          artifactId: id,
          artifactRevision: '1',
          artifactKind: kind,
          rendererId: 'theorem-output',
          lifecycle: 'ready',
          patchSequence: 1,
          ...(runId && { runId }),
          payload: {
            title,
            language,
            content: JSON.stringify(spec),
          },
        })!

      setFixtures({
        afmArtifact: makeArt(
          'afm-counter',
          'Standalone AFM Counter',
          'anywidget',
          'afm',
          {
            mediaType: AFM_MEDIA_TYPE,
            title: 'Standalone AFM Counter',
            _esm: AFM_WIDGET_ESM,
            _esmDigest: afmEsmDigest,
            _css: AFM_WIDGET_CSS,
            _cssDigest: afmCssDigest,
            state: {
              count: 0,
              probeUrl: `${window.location.origin}/host-secret-probe`,
            },
          },
        ),
        followArtifact: makeArt(
          'telemetry-follow',
          'Telemetry (Follow)',
          'anywidget',
          'anywidget',
          {
            mediaType: PAGES_ANYWIDGET_MEDIA_TYPE,
            title: 'Telemetry (Follow)',
            module: {
              kind: 'inline',
              text: TELEMETRY_WIDGET_ESM,
              mediaType: 'text/javascript',
              digest: telemetryEsmDigest,
            },
            state: { series: null },
            buffers: [
              {
                source: {
                  kind: 'workspace-file',
                  workspaceId: 'ws_e2e',
                  path: 'data/telemetry.json',
                  mode: 'follow',
                  mediaType: 'application/json',
                },
                path: ['series'],
              },
            ],
          },
          'run-live-1',
        ),
        pinArtifact: makeArt(
          'telemetry-pin',
          'Telemetry (Pinned)',
          'anywidget',
          'anywidget',
          {
            mediaType: PAGES_ANYWIDGET_MEDIA_TYPE,
            title: 'Telemetry (Pinned)',
            module: {
              kind: 'inline',
              text: TELEMETRY_WIDGET_ESM,
              mediaType: 'text/javascript',
              digest: telemetryEsmDigest,
            },
            state: { series: null },
            buffers: [
              {
                source: {
                  kind: 'workspace-file',
                  workspaceId: 'ws_e2e',
                  path: 'data/telemetry.json',
                  mode: 'pin',
                  hash: telemetryHash,
                  mediaType: 'application/json',
                },
                path: ['series'],
              },
            ],
          },
          'run-pin-1',
        ),
        tamperedArtifact: makeArt(
          'neg-tampered',
          'Tampered Source',
          'anywidget',
          'afm',
          {
            mediaType: AFM_MEDIA_TYPE,
            title: 'Tampered Source',
            _esm: 'export default {}',
            _esmDigest: `sha256:${'0'.repeat(64)}`,
          },
        ),
        unauthorizedArtifact: makeArt(
          'neg-unauth',
          'Unauthorized Source',
          'anywidget',
          'anywidget',
          {
            mediaType: PAGES_ANYWIDGET_MEDIA_TYPE,
            title: 'Unauthorized Source',
            module: {
              kind: 'inline',
              text: TELEMETRY_WIDGET_ESM,
              mediaType: 'text/javascript',
              digest: telemetryEsmDigest,
            },
            state: { series: null },
            buffers: [
              {
                source: {
                  kind: 'workspace-file',
                  workspaceId: 'ws_e2e',
                  path: 'data/secret.json',
                  mode: 'follow',
                  mediaType: 'application/json',
                },
                path: ['series'],
              },
            ],
          },
        ),
        wrongScopeArtifact: makeArt(
          'neg-wrong-scope',
          'Wrong Scope Source',
          'anywidget',
          'anywidget',
          {
            mediaType: PAGES_ANYWIDGET_MEDIA_TYPE,
            title: 'Wrong Scope Source',
            module: {
              kind: 'inline',
              text: TELEMETRY_WIDGET_ESM,
              mediaType: 'text/javascript',
              digest: telemetryEsmDigest,
            },
            state: { series: null },
            buffers: [
              {
                source: {
                  kind: 'workspace-file',
                  workspaceId: 'ws_other',
                  path: 'data/telemetry.json',
                  mode: 'follow',
                  mediaType: 'application/json',
                },
                path: ['series'],
              },
            ],
          },
        ),
        oversizedArtifact: makeArt(
          'neg-oversized',
          'Oversized Source',
          'anywidget',
          'anywidget',
          {
            mediaType: PAGES_ANYWIDGET_MEDIA_TYPE,
            title: 'Oversized Source',
            module: {
              kind: 'inline',
              text: TELEMETRY_WIDGET_ESM,
              mediaType: 'text/javascript',
              digest: telemetryEsmDigest,
            },
            state: { series: null },
            buffers: [
              {
                source: {
                  kind: 'workspace-file',
                  workspaceId: 'ws_e2e',
                  path: 'data/huge.json',
                  mode: 'follow',
                  mediaType: 'application/json',
                },
                path: ['series'],
              },
            ],
          },
        ),
        unpinnedCodeArtifact: makeArt(
          'neg-unpinned-code',
          'Unpinned Code Refused',
          'anywidget',
          'anywidget',
          {
            mediaType: PAGES_ANYWIDGET_MEDIA_TYPE,
            title: 'Unpinned Code Refused',
            module: {
              kind: 'workspace-file',
              workspaceId: 'ws_e2e',
              path: 'widgets/reload.js',
              mode: 'follow',
              mediaType: 'text/javascript',
            },
          },
        ),
        codeReloadArtifact: makeArt(
          'code-reload',
          'Explicit Code Reload',
          'anywidget',
          'anywidget',
          {
            mediaType: PAGES_ANYWIDGET_MEDIA_TYPE,
            title: 'Explicit Code Reload',
            allowCodeReload: true,
            module: {
              kind: 'workspace-file',
              workspaceId: 'ws_e2e',
              path: 'widgets/reload.js',
              mode: 'follow',
              mediaType: 'text/javascript',
            },
          },
        ),
        moduleViewArtifact: makeArt(
          'module-telemetry',
          'Module Telemetry (Follow)',
          'module-view',
          'module-view',
          {
            mediaType: PAGES_MODULE_VIEW_MEDIA_TYPE,
            title: 'Module Telemetry (Follow)',
            module: {
              kind: 'inline',
              text: MODULE_VIEW_ESM,
              mediaType: 'text/javascript',
              digest: moduleViewDigest,
            },
            files: {
              telemetry: {
                kind: 'workspace-file',
                workspaceId: 'ws_e2e',
                path: 'data/telemetry.json',
                mode: 'follow',
                mediaType: 'application/json',
              },
            },
          },
        ),
        liveCommArtifact: makeArt(
          'live-kernel-counter',
          'Live Kernel AFM Counter',
          'anywidget',
          'afm',
          {
            mediaType: AFM_MEDIA_TYPE,
            title: 'Live Kernel AFM Counter',
            _esm: LIVE_COMM_WIDGET_ESM,
            _esmDigest: liveCommEsmDigest,
            _css: AFM_WIDGET_CSS,
            _cssDigest: afmCssDigest,
            state: { ...firstComm.state, count: -1, doubled: -2 },
            kernelComm: {
              notebookId: 'nb-e2e',
              sessionId: 'sess-e2e',
              commId: firstComm.commId,
              leaseEpoch: sessionJson.leaseEpoch,
            },
          },
          'run-kernel-1',
        ),
      })
    })()
  }, [])

  return (
    <OutputFrameHostProvider
      value={{
        owners,
        threadId: 'thread-e2e',
        onAsk: (ref) => setAskedRefs((prev) => [...prev, ref]),
      }}
    >
      <main className="mx-auto flex max-w-5xl flex-col gap-6 p-6">
        <section id="doc-initial">
          <ArtifactView artifact={DOC_ARTIFACT} distance="interactive" latest />
        </section>

        <div className="flex flex-wrap gap-2">
          <button
            id="btn-open-outputs"
            type="button"
            disabled={!fixtures}
            onClick={() => setOpened(true)}
            className="rounded border border-separator bg-raised px-3 py-1.5 text-sm"
          >
            Open Output Suite
          </button>
          <button
            id="btn-mutate-data"
            type="button"
            onClick={() =>
              void workspace.write(
                'data/telemetry.json',
                JSON.stringify({ region: 'west', value: 250 }),
              )
            }
            className="rounded border border-separator bg-raised px-3 py-1.5 text-sm"
          >
            Mutate Data (100 → 250)
          </button>
          <button
            id="btn-delete-data"
            type="button"
            onClick={() => void workspace.remove('data/telemetry.json')}
            className="rounded border border-separator bg-raised px-3 py-1.5 text-sm"
          >
            Delete Data Source
          </button>
          <button
            id="btn-toggle-follow"
            type="button"
            onClick={() => setShowFollow((v) => !v)}
            className="rounded border border-separator bg-raised px-3 py-1.5 text-sm"
          >
            Toggle Follow View
          </button>
          <button
            id="btn-update-code"
            type="button"
            onClick={() =>
              void workspace.write('widgets/reload.js', RELOAD_WIDGET_V2)
            }
            className="rounded border border-separator bg-raised px-3 py-1.5 text-sm"
          >
            Update Code (v1 → v2)
          </button>
          <button
            id="btn-supersede-lease"
            type="button"
            onClick={() =>
              void fetch('/api/artifacts/v1/notebooks/nb-e2e/sessions', {
                method: 'POST',
                headers: {
                  'content-type': 'application/json',
                  'x-csrf-token': 'e2e-csrf-token',
                  'idempotency-key': crypto.randomUUID(),
                },
                body: JSON.stringify({
                  expectedLeaseEpoch: 1,
                  takeover: true,
                }),
              })
            }
            className="rounded border border-separator bg-raised px-3 py-1.5 text-sm"
          >
            Supersede Lease (1 → 2)
          </button>
        </div>

        <pre id="asked-refs" className="text-xs">
          {JSON.stringify(askedRefs)}
        </pre>

        {opened && fixtures ? (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <section id="view-afm">
              <ArtifactView
                artifact={fixtures.afmArtifact}
                distance="interactive"
                latest
              />
            </section>
            <section id="view-follow">
              {showFollow ? (
                <ArtifactView
                  artifact={fixtures.followArtifact}
                  distance="interactive"
                  latest
                />
              ) : (
                <div data-slot="follow-closed">Closed</div>
              )}
            </section>
            <section id="view-pin">
              <ArtifactView
                artifact={fixtures.pinArtifact}
                distance="interactive"
                latest
              />
            </section>
            <section id="view-code-reload">
              <ArtifactView
                artifact={fixtures.codeReloadArtifact}
                distance="interactive"
                latest
              />
            </section>
            <section id="view-module">
              <ArtifactView
                artifact={fixtures.moduleViewArtifact}
                distance="interactive"
                latest
              />
            </section>
            <section id="view-live-comm">
              <ArtifactView
                artifact={fixtures.liveCommArtifact}
                distance="interactive"
                latest
              />
            </section>
            <section id="view-live-pinned">
              <ArtifactView
                artifact={fixtures.liveCommArtifact}
                distance="interactive"
                latest={false}
              />
            </section>
            <section id="view-tampered">
              <ArtifactView
                artifact={fixtures.tamperedArtifact}
                distance="interactive"
                latest
              />
            </section>
            <section id="view-unauthorized">
              <ArtifactView
                artifact={fixtures.unauthorizedArtifact}
                distance="interactive"
                latest
              />
            </section>
            <section id="view-wrong-scope">
              <ArtifactView
                artifact={fixtures.wrongScopeArtifact}
                distance="interactive"
                latest
              />
            </section>
            <section id="view-oversized">
              <ArtifactView
                artifact={fixtures.oversizedArtifact}
                distance="interactive"
                latest
              />
            </section>
            <section id="view-unpinned-code">
              <ArtifactView
                artifact={fixtures.unpinnedCodeArtifact}
                distance="interactive"
                latest
              />
            </section>
          </div>
        ) : null}
      </main>
    </OutputFrameHostProvider>
  )
}

createRoot(document.getElementById('root')!).render(<App />)
