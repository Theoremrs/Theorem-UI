// SOURCING: the vault's pages (lib/modules/store.ts) and Theorem's page owner
// (lib/pages/api.ts): a placement is one `insert`, against the revision the page
// is at, so nothing else on it is written.
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useRouter } from '@tanstack/react-router'
import { useState } from 'react'
import { Choice, Section } from '@/components/program/section'
import { Button } from '@/components/ui/button'
import { parsePage } from '@/lib/modules/contract'
import type { ComponentData, PageDocument } from '@/lib/modules/contract'
import { mapLayout, newInstanceId, pageComponents } from '@/lib/modules/layout'
import { useCreatePage, usePages, useSavePage, useVaultClient } from '@/lib/modules/store'
import { conflictRevision, pageOwner } from '@/lib/pages/api'
import type { PageOp } from '@/lib/pages/contract'
import { describeError } from '@/lib/theorem/client'
import type { WorkspaceClient } from '@/lib/workspace/types'
import { workspaceTreeKey } from '@/lib/workspace/workspaces'

export const STUDIO_MODULE = 'theorem.studio'

const NEW = '\u0000new'

const words = (value: unknown) =>
  typeof value === 'string' && value.trim() ? value.trim() : undefined

const existingPlacement = (
  layout: PageDocument['layout'],
  interfaceId: string,
): ComponentData | undefined =>
  [...pageComponents(layout)].find(
    (one) => one.type === STUDIO_MODULE && one.props.interface === interfaceId,
  )

export function AddToPage(props: { id: string; digest: string; title: string }) {
  const { client, missing, isPending } = useVaultClient()
  return (
    <Section title="On a page">
      {client ? (
        <Pages client={client} {...props} />
      ) : (
        <p className="text-xs text-ink-muted">{isPending ? 'Opening your vault…' : `Pages are in your vault. ${missing}`}</p>
      )}
    </Section>
  )
}

function Pages({ client, id, digest, title }: { client: WorkspaceClient; id: string; digest: string; title: string }) {
  const { pages } = usePages(client)
  const queryClient = useQueryClient()
  const router = useRouter({ warn: false }) as ReturnType<typeof useRouter> | undefined
  const save = useSavePage(client)
  const create = useCreatePage(client)
  const [path, setPath] = useState<string>(NEW)
  const [mode, setMode] = useState<'independent' | 'linked'>('independent')
  const selectedPage =
    path === NEW ? undefined : pages.find(({ entry }) => entry.path === path)?.page
  const canLink = Boolean(selectedPage && existingPlacement(selectedPage.layout, id))
  const component = (instance?: string) => ({
    type: STUDIO_MODULE,
    props: {
      id: newInstanceId(STUDIO_MODULE),
      v: 1,
      title,
      interface: id,
      revision: digest,
      ...(instance && { instance }),
    },
  })
  const place = useMutation({
    mutationFn: async () => {
      if (path === NEW)
        return create.mutateAsync({
          title,
          template: { layout: { root: { props: {} }, content: [component()] } },
        })
      const listed = pages.find(({ entry }) => entry.path === path)
      if (!listed?.page) throw new Error('That page could not be read.')
      const link = mode === 'linked'
      const owner = pageOwner(client)
      if (owner) {
        const now = await owner.read(path)
        const existing = link ? existingPlacement(now.page.layout, id) : undefined
        const shared = existing ? (words(existing.props.instance) ?? crypto.randomUUID()) : undefined
        const ops: PageOp[] = []
        if (existing && shared && !words(existing.props.instance)) {
          ops.push({ op: 'set_props', componentId: existing.props.id, props: { instance: shared } })
        }
        ops.push({
          op: 'insert',
          component: component(shared),
          index: now.page.layout.content.length,
        })
        await owner.patch({
          path,
          expectedRevision: now.revision,
          ops,
        })
      } else {
        // Read now, so what is written goes over exactly what was read.
        const file = await client.read(path)
        const now = parsePage(path, new TextDecoder().decode(file.bytes))
        const existing = link ? existingPlacement(now.layout, id) : undefined
        const shared = existing ? (words(existing.props.instance) ?? crypto.randomUUID()) : undefined
        const baseLayout =
          existing && shared && !words(existing.props.instance)
            ? mapLayout(now.layout, (one) =>
                one.props.id === existing.props.id
                  ? { ...one, props: { ...one.props, instance: shared } }
                  : one,
              )
            : now.layout
        const page: PageDocument = {
          ...now,
          layout: { ...baseLayout, content: [...baseLayout.content, component(shared)] },
        }
        await save.mutateAsync({ path, page, hash: file.hash })
      }
      await queryClient.invalidateQueries({ queryKey: workspaceTreeKey(client.workspace.id) })
      await queryClient.invalidateQueries({ queryKey: ['modules', 'page', client.workspace.id, path] })
      return listed.entry
    },
  })
  return (
    <div className="flex flex-col gap-2 text-xs">
      <Choice
        label="Page"
        value={path}
        options={[
          { value: NEW, label: 'A new page' },
          ...pages.flatMap(({ entry, page }) => (page ? [{ value: entry.path, label: page.title }] : [])),
        ]}
        onChange={(next) => {
          setPath(next)
          setMode('independent')
        }}
      />
      {canLink && (
        <Choice
          label="Placement"
          value={mode}
          options={[
            { value: 'independent', label: 'Independent copy' },
            { value: 'linked', label: 'Linked to existing placement' },
          ]}
          onChange={setMode}
        />
      )}
      <Button size="sm" variant="outline" className="self-start pointer-coarse:min-h-11 pointer-coarse:min-w-11" disabled={place.isPending} onClick={() => place.mutate()}>
        {place.isPending ? 'Adding…' : 'Add to page'}
      </Button>
      {place.isError && (
        <p role="alert" className="text-destructive">
          {conflictRevision(place.error) === undefined
            ? describeError(place.error)
            : 'That page changed while this was being added. Nothing was written. Try again.'}
        </p>
      )}
      {place.data && (
        <p role="status" className="flex flex-wrap items-center gap-2 text-ink">
          It is on the page. A later save here changes the page only when you add it again or update it there.
          <Button
            size="sm"
            variant="ghost"
            className="pointer-coarse:min-h-11 pointer-coarse:min-w-11"
            onClick={() => void router?.navigate({ to: '/pages/$pageId', params: { pageId: place.data.id } })}
          >
            Open page
          </Button>
        </p>
      )}
    </div>
  )
}
