// SOURCING: the agent sidebar's own parts over the content of the reference picture (over9k-sidebar's preview.png), so the two can be read side by side.
import { useState } from 'react'
import { PanelLeft, Search } from 'lucide-react'
import {
  AgentRow,
  AgentSidebar,
  AgentSidebarAction,
  LocalModelChip,
  MachineSection,
  ProjectGroup,
  StartedRow,
} from './agent-sidebar'

/** The work the storefront's agent handed to the api project. */
const SCHEMA_LINK = 'schema'

export function AgentSidebarStory() {
  const [project, setProject] = useState('storefront')
  const [agent, setAgent] = useState('schema')
  const [action, setAction] = useState('')
  const projectProps = (name: string) => ({
    name,
    selected: project === name,
    onSelect: () => setProject(name),
  })
  const agentProps = (id: string) => ({
    selected: agent === id,
    onSelect: () => setAgent(id),
  })
  return (
    <div
      data-last-action={action || undefined}
      className="flex min-h-dvh justify-center bg-rail p-6"
    >
      <div className="h-[540px] w-80 overflow-hidden rounded-xl border border-separator bg-sidebar">
        <AgentSidebar
          title="Theorem"
          actions={
            <>
              <AgentSidebarAction
                label="Search"
                onClick={() => setAction('search')}
              >
                <Search aria-hidden="true" />
              </AgentSidebarAction>
              <AgentSidebarAction
                label="Hide sidebar"
                onClick={() => setAction('hide')}
              >
                <PanelLeft aria-hidden="true" />
              </AgentSidebarAction>
            </>
          }
        >
          <MachineSection
            name="This computer"
            online
            trailing={<LocalModelChip name="Qwen3.8" vendor="qwen" />}
          >
            <ProjectGroup
              {...projectProps('storefront')}
              color="blue"
              repository="https://github.com"
              changed={4}
              ahead={2}
            >
              <AgentRow
                {...agentProps('checkout')}
                title="Checkout redesign"
                status="working"
                vendor="anthropic"
                model="Opus 5.5"
                details={['high']}
                contextPercent={42}
              >
                <StartedRow
                  title="Audit the cart tests"
                  kind="subagent"
                  age="2m"
                />
                <StartedRow
                  title="Update the API schema"
                  kind="agent"
                  age="1m"
                  linkId={SCHEMA_LINK}
                  onSelect={() => setAgent('schema')}
                />
                <StartedRow title="npm run dev" kind="process" age="18m" />
              </AgentRow>
              <AgentRow
                {...agentProps('webhook')}
                title="Fix flaky payment webhook"
                status="needs-you"
                vendor="openai"
                model="GPT-6.1 Terra"
                contextPercent={71}
                age="4m"
              />
              <AgentRow
                {...agentProps('css')}
                title="Tidy the CSS"
                status="working"
                vendor="qwen"
                model="Qwen3.8 Coder"
                details={['local']}
                contextPercent={24}
              />
            </ProjectGroup>
            <ProjectGroup
              {...projectProps('api')}
              color="green"
              repository="https://github.com"
              behind={1}
            >
              <AgentRow
                {...agentProps('schema')}
                title="Update the API schema"
                status="working"
                vendor="anthropic"
                model="Opus 5.5"
                contextPercent={18}
                linkId={SCHEMA_LINK}
              />
            </ProjectGroup>
            <ProjectGroup {...projectProps('ios-app')} color="orange">
              <AgentRow
                {...agentProps('onboarding')}
                title="Onboarding screens"
                status="done"
                vendor="anthropic"
                model="Fable 5.2"
                contextPercent={33}
                age="now"
              />
            </ProjectGroup>
          </MachineSection>
          <MachineSection name="studio-mac" kind="remote" online>
            <ul>
              <AgentRow
                {...agentProps('deploy')}
                title="Check the deploy"
                status="done"
                vendor="openai"
                model="GPT-6.1 Terra"
                contextPercent={12}
                age="1h"
              />
            </ul>
          </MachineSection>
        </AgentSidebar>
      </div>
    </div>
  )
}
