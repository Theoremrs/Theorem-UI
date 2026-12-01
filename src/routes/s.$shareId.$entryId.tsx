// SOURCING: @tanstack/react-router file route outside the _chat layout, so no sign-in gate and none of the app shell; the page reads through the same-origin /api/publish/v1/public proxy.
import { createFileRoute, useRouter } from '@tanstack/react-router'
import { PublicShare } from '@/components/notes/share/public-share'

export const Route = createFileRoute('/s/$shareId/$entryId')({
  // A reader's page: Theorem's rendered HTML is read in the browser.
  ssr: false,
  head: () => ({ meta: [{ title: 'Shared note' }] }),
  component: SharedPage,
})

function SharedPage() {
  const { shareId, entryId } = Route.useParams()
  const router = useRouter()
  return (
    <PublicShare
      shareId={shareId}
      entryId={entryId}
      onOpen={(address) => router.history.push(address)}
    />
  )
}
