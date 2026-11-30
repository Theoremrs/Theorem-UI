// SOURCING: @tanstack/react-router file route outside the _chat layout, so no sign-in gate and none of the app shell; a splat carries the page path inside the site.
import { createFileRoute, useRouter } from '@tanstack/react-router'
import { PublicSite } from '@/components/notes/publish/public-site'

export const Route = createFileRoute('/site/$slug/$')({
  ssr: false,
  head: () => ({ meta: [{ title: 'Published site' }] }),
  component: SitePage,
})

function SitePage() {
  const { slug, _splat } = Route.useParams()
  const router = useRouter()
  return (
    <PublicSite
      slug={slug}
      path={_splat ?? ''}
      onOpen={(address) => router.history.push(address)}
    />
  )
}
