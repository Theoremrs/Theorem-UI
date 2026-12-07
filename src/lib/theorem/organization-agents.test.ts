// SOURCING: none — bun:test over ./organization-agents' pure helpers with agents and packages built by hand
import { beforeEach, describe, expect, test } from 'bun:test'
import {
  agentName,
  agentTurnOptions,
  chosenAgentId,
  lineageLine,
  packageFileName,
  parsePackage,
  percent,
  reconcileChosenAgent,
  resolutionLine,
  useChosenAgent,
} from './organization-agents'
import { changeRecipient } from './conversation-recipient'
import type { AssistantState } from '@assistant-ui/react'
import { useComposerReferences } from '@/components/chat/composer-references'
import type {
  AgentPackage,
  OrganizationAgent,
  OrganizationAgents,
} from './organization-agents'

const agent = (patch: Partial<OrganizationAgent> = {}): OrganizationAgent => ({
  agent_id: 'agent:ada',
  primary: false,
  profile: { name: 'Ada', representation: { kind: 'theo', reference: null } },
  lineage: [],
  knowledge: {},
  knowledge_resolution: {
    state: 'resolved',
    provider: 'rustyred.embedded',
    source: 'default',
  },
  ...patch,
})

describe('agentName', () => {
  test('uses the profile name, else Theo for the primary, else the id', () => {
    expect(agentName(agent())).toBe('Ada')
    expect(agentName(agent({ profile: null, primary: true }))).toBe('Theo')
    expect(agentName(agent({ profile: null }))).toBe('agent:ada')
  })
})

describe('lineageLine', () => {
  test('says nothing for an agent made here', () => {
    expect(lineageLine(agent())).toBeUndefined()
  })
  test('names the source of an imported copy', () => {
    expect(
      lineageLine(
        agent({
          lineage: [
            { kind: 'imported_copy', source_agent_id: 'agent:release' },
          ],
        }),
      ),
    ).toBe('Imported copy of agent:release')
  })
})

describe('resolutionLine', () => {
  test('says where knowledge lives and why', () => {
    expect(resolutionLine(agent().knowledge_resolution)).toBe(
      'Knowledge in rustyred.embedded, the default',
    )
    expect(
      resolutionLine({ state: 'resolved', provider: 'acme', source: 'host' }),
    ).toBe('Knowledge in acme, supplied by this host')
  })
  test('passes a failure on in Theorem’s words', () => {
    expect(
      resolutionLine({
        state: 'failed',
        binding: { provider: 'acme.vectors' },
        reason: 'acme.vectors is not on this host',
      }),
    ).toBe('acme.vectors is not on this host')
  })
})

const read = (
  organizationId: string | null,
  agents: OrganizationAgent[],
): OrganizationAgents => ({
  served: true,
  organizationId,
  revision: 1,
  multipleAgents: true,
  agents,
})

const theo = agent({ agent_id: 'agent:theo', primary: true, profile: null })
const ada = agent()
const bo = agent({ agent_id: 'agent:bo' })

const persisted = (agentId?: string) =>
  useChosenAgent.setState({
    recipients: agentId ? { 'thread-a': { agentId, organizationId: 'org:a' } } : {},
    roster: undefined,
  })

describe('conversation recipient', () => {
  beforeEach(() => persisted())

  test('an explicit choice is confined to the conversation making it', () => {
    reconcileChosenAgent(read('org:a', [theo, ada, bo]))
    useChosenAgent.getState().choose('agent:ada', 'thread-a')
    expect(agentTurnOptions('thread-a')).toEqual({ agent: 'agent:ada' })
    expect(agentTurnOptions('thread-b')).toEqual({})
    useChosenAgent.getState().choose('agent:bo', 'thread-b')
    expect(agentTurnOptions('thread-a')).toEqual({ agent: 'agent:ada' })
    expect(agentTurnOptions('thread-b')).toEqual({ agent: 'agent:bo' })
  })

  test('an unsaved conversation keeps its recipient through thread initialization', () => {
    reconcileChosenAgent(read('org:a', [theo, ada]))
    useChosenAgent.getState().choose('agent:ada', 'local')
    expect(agentTurnOptions('durable', 'local')).toEqual({ agent: 'agent:ada' })
    useChosenAgent.getState().adopt('local', 'durable')
    expect(agentTurnOptions('durable')).toEqual({ agent: 'agent:ada' })
    expect(agentTurnOptions('local')).toEqual({})
  })

  test('blocks a saved binding until the same organization confirms the agent', () => {
    persisted('agent:ada')
    expect(() => agentTurnOptions('thread-a')).toThrow('recipient is unavailable')
    reconcileChosenAgent(read('org:b', [theo, ada]))
    expect(() => agentTurnOptions('thread-a')).toThrow('recipient is unavailable')
    reconcileChosenAgent(read('org:a', [theo, ada]))
    expect(agentTurnOptions('thread-a')).toEqual({ agent: 'agent:ada' })
  })

  test('keeps the recipient attached to a draft after an agent is removed', () => {
    persisted('agent:ada')
    reconcileChosenAgent(read('org:a', [theo, bo]))
    expect(chosenAgentId(useChosenAgent.getState(), 'thread-a')).toBe('agent:ada')
    expect(() => agentTurnOptions('thread-a')).toThrow('recipient is unavailable')
    useChosenAgent.getState().choose('agent:bo', 'thread-a')
    expect(agentTurnOptions('thread-a')).toEqual({ agent: 'agent:bo' })
  })

  test('puts away and restores a draft and its context for its own recipient', () => {
    reconcileChosenAgent(read('org:a', [theo, ada, bo]))
    let text = 'draft to the primary agent'
    let quote: AssistantState['composer']['quote'] = { messageId: 'source', text: 'quoted primary text' }
    const composer = {
      getState: () => ({
        text, quote, dictation: undefined, submission: undefined, attachments: [],
        queue: [],
      }) as unknown as AssistantState['composer'],
      setText: (next: string) => { text = next },
      setQuote: (next?: typeof quote) => { quote = next },
      clearAttachments: async () => {},
      addAttachment: async () => {},
    }
    const primaryDraft = JSON.stringify(['switch-draft', null])
    useComposerReferences.getState().activateDraft(primaryDraft)
    const reference = {
      location: { resource: { kind: 'delegation' as const, runId: 'run-a', delegationId: 'delegation-a' } },
    }
    useComposerReferences.getState().add(reference)

    expect(changeRecipient(composer, 'switch-draft', 'agent:ada')).toBe(true)
    expect(text).toBe('')
    expect(quote).toBeUndefined()
    expect(useComposerReferences.getState().references).toEqual([])
    text = 'draft to Ada'
    expect(changeRecipient(composer, 'switch-draft', null)).toBe(true)
    expect(text).toBe('draft to the primary agent')
    expect(quote?.text).toBe('quoted primary text')
    expect(useComposerReferences.getState().references).toEqual([reference])
    expect(changeRecipient(composer, 'switch-draft', 'agent:ada')).toBe(true)
    useComposerReferences.getState().consumeForDraft(primaryDraft, [reference])
    expect(text).toBe('draft to Ada')
    expect(useComposerReferences.getState().forDraft(primaryDraft)).toEqual([])
  })
})

describe('parsePackage', () => {
  test('refuses what is not JSON or not a package', () => {
    expect(() => parsePackage('nope')).toThrow('not JSON')
    expect(() => parsePackage('{"format":"other"}')).toThrow(
      'not a Theorem agent package',
    )
  })
  test('reads a package', () => {
    const text = JSON.stringify({
      format: 'theorem.agent-package',
      mode: 'template',
      package_hash: 'h',
      agent: { agent_id: 'agent:ada' },
    })
    expect(parsePackage(text).mode).toBe('template')
  })
})

describe('packageFileName', () => {
  const pkg = (name?: string): AgentPackage => ({
    format: 'theorem.agent-package',
    mode: 'template',
    package_hash: 'h',
    agent: {
      agent_id: 'agent:a',
      profile: name
        ? { name, representation: { kind: 'theo', reference: null } }
        : null,
    },
  })
  test('slugs the agent name', () => {
    expect(packageFileName(pkg('Release Desk!'))).toBe(
      'release-desk.theorem-agent.json',
    )
    expect(packageFileName(pkg())).toBe('agent.theorem-agent.json')
    expect(packageFileName(pkg('???'))).toBe('agent.theorem-agent.json')
  })
})

describe('percent', () => {
  test('rounds recall and shows a dash when nothing was expected', () => {
    expect(percent(0.666)).toBe('67%')
    expect(percent(null)).toBe('–')
  })
})
