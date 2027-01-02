// SOURCING: @tanstack/react-router file route (validateSearch for the rule a link asks for) over the settings frame; the screen is components/settings/filing-rules
import { createFileRoute } from '@tanstack/react-router'
import { FilingRules } from '@/components/settings/filing-rules/filing-rules'
import { SettingsPage } from '@/components/settings/settings-frame'

export const Route = createFileRoute('/settings/filing-rules')({
  validateSearch: (search: Record<string, unknown>): { rule?: string } => ({
    rule: typeof search.rule === 'string' ? search.rule : undefined,
  }),
  component: FilingRulesSettings,
})

function FilingRulesSettings() {
  return (
    <SettingsPage
      title="Filing rules"
      description="Rules that file your documents into folders without asking. A rule acts only while you have turned it on."
    >
      <FilingRules linked={Route.useSearch().rule} />
    </SettingsPage>
  )
}
