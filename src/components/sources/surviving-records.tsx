// SOURCING: ./../crm/context-manifest-part RecordLink, the one way a memory surface links a record
import { RecordLink } from '@/components/crm/context-manifest-part'
import { parseEvidence } from '@/components/crm/proposal'

/** What a removal left standing, because another source supports it too. */
export function SurvivingRecords({ records }: { records: readonly string[] }) {
  if (!records.length) return null
  return (
    <ul aria-label="Records that remain" className="flex flex-wrap gap-2 text-xs">
      {records.map((reference) => {
        const ref = parseEvidence(reference)
        return (
          <li key={reference}>
            {ref ? (
              <RecordLink
                type={undefined}
                typeName={ref.objectType}
                recordId={ref.recordId}
              >
                {`Open ${ref.objectType.toLowerCase()}`}
              </RecordLink>
            ) : (
              reference
            )}
          </li>
        )
      })}
    </ul>
  )
}
