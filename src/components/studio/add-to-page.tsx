// SOURCING: the vault's pages (lib/modules/store.ts) and Theorem's page owner
// (lib/pages/api.ts): a placement is one `insert`, against the revision the page
// is at, so nothing else on it is written.
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useRouter } from '@tanstack/react-router'
import { useState } from 'react'
import { Choice, Section } from '@/components/program/section'
import { Button } from '@/components/ui/button'
import { parsePage } from '@/lib/modules/contract'
import type { PageDocument } from '@/lib/modules/contract'
import { newInstanceId } from '@/lib/modules/layout'
import { useCreatePage, usePages, useSavePage, useVaultClient } from '@/lib/modules/store'
import { conflictRevision, pageOwner } from '@/lib/pages/api'
import { describeError } from '@/lib/theorem/client'
import type { WorkspaceClient } from '@/lib/workspace/types'
import { workspaceTreeKey } from '@/lib/workspace/workspaces'

export const STUDIO_MODULE = 'theorem.studio'

const NEW = '\u0000new'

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
  const component = () => ({
    type: STUDIO_MODULE,
    props: { id: newInstanceId(STUDIO_MODULE), v: 1, title, interface: id, revision: digest },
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
      const owner = pageOwner(client)
      if (owner) {
        const now = await owner.read(path)
        await owner.patch({
          path,
          expectedRevision: now.revision,
          ops: [{ op: 'insert', component: component(), index: now.page.layout.content.length }],
        })
      } else {
        // Read now, so what is written goes over exactly what was read.
        const file = await client.read(path)
        const now = parsePage(path, new TextDecoder().decode(file.bytes))
        const page: PageDocument = {
          ...now,
          layout: { ...now.layout, content: [...now.layout.content, component()] },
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
        onChange={setPath}
      />
      <Button size="sm" variant="outline" className="self-start" disabled={place.isPending} onClick={() => place.mutate()}>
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
            onClick={() => void router?.navigate({ to: '/pages/$pageId', params: { pageId: place.data.id } })}
          >
            Open page
          </Button>
        </p>
      )}
    </div>
  )
}
