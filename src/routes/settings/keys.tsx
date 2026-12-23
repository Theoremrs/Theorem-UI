// SOURCING: coss ui Input, Badge, Empty; the settings frame (one row per key or machine with its state and action);
// lib/theorem/credentials (provider API keys) and lib/theorem/machines (generic compute machines).
import { createFileRoute } from '@tanstack/react-router'
import { useId, useState } from 'react'
import { Badge } from '@/components/coss/badge'
import { Empty, EmptyDescription, EmptyTitle } from '@/components/coss/empty'
import { Input } from '@/components/coss/input'
import { Icon } from '@/components/icons'
import {
  SettingsBox,
  SettingsPage,
  SettingsRow,
  SettingsSection,
} from '@/components/settings/settings-frame'
import { Button } from '@/components/ui/button'
import { describeError } from '@/lib/theorem/client'
import { useCredentialMutations, useCredentials } from '@/lib/theorem/credentials'
import type { Credential } from '@/lib/theorem/credentials'
import { useMachineMutations, useMachines } from '@/lib/theorem/machines'
import type { ComputeMachine } from '@/lib/theorem/machines'

export const Route = createFileRoute('/settings/keys')({
  component: KeysSettings,
})

const MAIN_PROVIDER = 'openrouter'

export function KeysSettings() {
  const { data: credentials = [], error, isPending } = useCredentials()
  const main = credentials.find((credential) => credential.provider === MAIN_PROVIDER)
  const others = credentials.filter((credential) => credential.provider !== MAIN_PROVIDER)

  return (
    <SettingsPage title="API keys">
      {error ? (
        <Empty className="rounded-lg border border-separator">
          <EmptyTitle>Theorem did not list its keys</EmptyTitle>
          <EmptyDescription>{describeError(error)}</EmptyDescription>
        </Empty>
      ) : isPending ? (
        <p className="text-sm text-ink-muted">Checking...</p>
      ) : (
        <>
          {main && (
            <SettingsSection title={main.name}>
              <SettingsBox>
                <ProviderKey credential={main} main />
              </SettingsBox>
            </SettingsSection>
          )}
          {others.length > 0 && (
            <SettingsSection title="Other providers">
              <SettingsBox>
                {others.map((credential) => (
                  <ProviderKey key={credential.provider} credential={credential} />
                ))}
              </SettingsBox>
            </SettingsSection>
          )}
          <MachinesSection />
        </>
      )}
    </SettingsPage>
  )
}

function status(credential: Credential) {
  if (credential.source === 'personal')
    return {
      label: `Your key, ending ${credential.last4 ?? '····'}`,
      variant: 'success' as const,
    }
  if (credential.source === 'deployment')
    return { label: "Your Theorem's own key", variant: 'secondary' as const }
  return { label: 'No key', variant: 'warning' as const }
}

function ProviderKey({
  credential,
  main = false,
}: {
  credential: Credential
  main?: boolean
}) {
  const { save, remove } = useCredentialMutations(credential.provider)
  const [apiKey, setApiKey] = useState('')
  const [editing, setEditing] = useState(false)
  const inputId = useId()
  const errorId = useId()
  const headingId = useId()

  const { name } = credential
  const state = status(credential)
  const isTheirs = credential.source === 'personal'
  const showForm = editing || (main && !isTheirs)

  return (
    <>
      <SettingsRow
        Mark={Icon.Key}
        title={<span id={headingId}>{`${name} key`}</span>}
        description={<Badge variant={state.variant}>{state.label}</Badge>}
      >
        {!editing && isTheirs && (
          <div className="flex gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setEditing(true)}
            >
              Replace
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={remove.isPending}
              onClick={() => remove.mutate()}
            >
              Remove
            </Button>
          </div>
        )}
        {!editing && !isTheirs && !main && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setEditing(true)}
          >
            Add key
          </Button>
        )}
      </SettingsRow>
      {remove.error && (
        <p role="alert" className="px-3 pb-3 text-sm text-redwood">
          {describeError(remove.error)}
        </p>
      )}
      {showForm && (
        <form
          aria-labelledby={headingId}
          className="flex flex-col gap-2 px-3 py-3"
          onSubmit={(event) => {
            event.preventDefault()
            if (!apiKey.trim()) return
            save.mutate(apiKey.trim(), {
              onSuccess: () => {
                setApiKey('')
                setEditing(false)
              },
            })
          }}
        >
          <div className="flex gap-2">
            <Input
              id={inputId}
              name="apiKey"
              type="password"
              required
              autoComplete="new-password"
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              placeholder={main ? 'sk-or-v1-...' : 'API key'}
              aria-label={`${name} API key`}
              aria-invalid={save.error ? true : false}
              aria-describedby={save.error ? errorId : undefined}
              value={apiKey}
              onChange={(event) => setApiKey(event.target.value)}
              className="flex-1 font-mono"
            />
            <Button
              type="submit"
              size="sm"
              className="h-9"
              disabled={save.isPending}
            >
              {save.isPending ? 'Checking...' : 'Save key'}
            </Button>
            {editing && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-9"
                onClick={() => setEditing(false)}
              >
                Cancel
              </Button>
            )}
          </div>
          {save.error && (
            <p id={errorId} role="alert" className="text-sm text-redwood">
              {describeError(save.error)}
            </p>
          )}
        </form>
      )}
    </>
  )
}

const RUNPOD_API_URL = 'https://api.runpod.io/v2'

function isRunPodAccountMachine(machine: ComputeMachine): boolean {
  if (
    machine.id === 'runpod' ||
    machine.capabilities.includes('runpod') ||
    machine.capabilities.includes('runpod_api')
  ) {
    return true
  }
  return /^https:\/\/(api|rest)\.runpod\.(io|ai)(\/v[12](\/pods)?|\/graphql)?\/?$/i.test(
    machine.url,
  )
}

function RunPodKeyRow({ machine }: { machine: ComputeMachine | undefined }) {
  const { add, update, remove } = useMachineMutations()
  const [apiKey, setApiKey] = useState('')
  const [editing, setEditing] = useState(false)
  const inputId = useId()
  const errorId = useId()
  const headingId = useId()

  const configured = Boolean(machine)
  const saving = add.isPending || update.isPending
  const saveError = update.error ?? add.error

  return (
    <>
      <SettingsRow
        Mark={Icon.Key}
        title={<span id={headingId}>RunPod key</span>}
        description={
          <Badge variant={configured ? 'success' : 'warning'}>
            {configured
              ? `Your key, ending ${machine?.last4 ?? '····'}`
              : 'No key'}
          </Badge>
        }
      >
        {!editing && configured && machine && (
          <div className="flex gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                add.reset()
                update.reset()
                setEditing(true)
              }}
            >
              Replace
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={remove.isPending}
              onClick={() => remove.mutate(machine.id)}
            >
              Remove
            </Button>
          </div>
        )}
        {!editing && !configured && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              add.reset()
              update.reset()
              setEditing(true)
            }}
          >
            Add key
          </Button>
        )}
      </SettingsRow>
      {remove.error && (
        <p role="alert" className="px-3 pb-3 text-sm text-redwood">
          {describeError(remove.error)}
        </p>
      )}
      {editing && (
        <form
          aria-labelledby={headingId}
          className="flex flex-col gap-2 px-3 py-3"
          onSubmit={(event) => {
            event.preventDefault()
            const trimmed = apiKey.trim()
            if (!trimmed) return
            const done = () => {
              setApiKey('')
              setEditing(false)
            }
            if (machine) {
              update.mutate(
                {
                  id: machine.id,
                  name: 'RunPod',
                  url: RUNPOD_API_URL,
                  token: trimmed,
                },
                { onSuccess: done },
              )
            } else {
              add.mutate(
                {
                  name: 'RunPod',
                  url: RUNPOD_API_URL,
                  token: trimmed,
                },
                { onSuccess: done },
              )
            }
          }}
        >
          <div className="flex gap-2">
            <Input
              id={inputId}
              name="runpodApiKey"
              type="password"
              required
              autoFocus
              autoComplete="new-password"
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              placeholder="rpa_..."
              aria-label="RunPod API key"
              aria-invalid={saveError ? true : false}
              aria-describedby={saveError ? errorId : undefined}
              value={apiKey}
              onChange={(event) => setApiKey(event.target.value)}
              className="flex-1 font-mono"
            />
            <Button
              type="submit"
              size="sm"
              className="h-9"
              disabled={saving}
            >
              {saving ? 'Checking...' : 'Save key'}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-9"
              onClick={() => {
                add.reset()
                update.reset()
                setApiKey('')
                setEditing(false)
              }}
            >
              Cancel
            </Button>
          </div>
          {Boolean(saveError) && (
            <p id={errorId} role="alert" className="text-sm text-redwood">
              {describeError(saveError)}
            </p>
          )}
        </form>
      )}
    </>
  )
}

function MachinesSection() {
  const { data: machines = [], error } = useMachines()
  const { add } = useMachineMutations()
  const [adding, setAdding] = useState(false)
  const formId = useId()

  const runpod = machines.find(isRunPodAccountMachine)
  const customMachines = machines.filter((m) => m.id !== runpod?.id)

  return (
    <SettingsSection
      title="Machines"
      action={
        !adding ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-expanded={adding}
            aria-controls={formId}
            onClick={() => setAdding(true)}
          >
            Add a machine
          </Button>
        ) : undefined
      }
    >
      <SettingsBox>
        {error ? (
          <p role="alert" className="px-3 py-3 text-sm text-redwood">
            {describeError(error)}
          </p>
        ) : null}
        {!error && <RunPodKeyRow machine={runpod} />}
        {customMachines.map((machine) => (
          <MachineRow key={machine.id} machine={machine} />
        ))}
        {adding && (
          <MachineForm
            id={formId}
            heading="Add a machine"
            submitLabel="Add machine"
            pending={add.isPending}
            error={add.error}
            onCancel={() => {
              add.reset()
              setAdding(false)
            }}
            onSubmit={(values) => {
              add.mutate(values, {
                onSuccess: () => setAdding(false),
              })
            }}
          />
        )}
      </SettingsBox>
    </SettingsSection>
  )
}

function MachineRow({ machine }: { machine: ComputeMachine }) {
  const { update, remove } = useMachineMutations()
  const [editing, setEditing] = useState(false)
  const formId = useId()

  return (
    <>
      <SettingsRow
        Mark={Icon.Terminal}
        title={
          <span className="flex flex-wrap items-center gap-2">
            <span>{machine.name}</span>
            <Badge variant="success">
              {machine.last4 ? `Connected · ····${machine.last4}` : 'Connected'}
            </Badge>
          </span>
        }
        description={
          <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-ink-muted">
            <span className="truncate">{machine.url}</span>
            {machine.capabilities.length > 0 && (
              <span className="text-ink-faint">
                · {machine.capabilities.slice(0, 3).join(', ')}
              </span>
            )}
          </span>
        }
      >
        {!editing && (
          <div className="flex gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              aria-expanded={editing}
              aria-controls={formId}
              onClick={() => setEditing(true)}
            >
              Edit
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={remove.isPending}
              onClick={() => remove.mutate(machine.id)}
            >
              Remove
            </Button>
          </div>
        )}
      </SettingsRow>
      {remove.error && (
        <p role="alert" className="px-3 pb-3 text-sm text-redwood">
          {describeError(remove.error)}
        </p>
      )}
      {editing && (
        <MachineForm
          id={formId}
          heading={`Edit ${machine.name}`}
          submitLabel="Save"
          initialName={machine.name}
          initialUrl={machine.url}
          pending={update.isPending}
          error={update.error}
          onCancel={() => {
            update.reset()
            setEditing(false)
          }}
          onSubmit={(values) => {
            update.mutate(
              { id: machine.id, ...values },
              {
                onSuccess: () => setEditing(false),
              },
            )
          }}
        />
      )}
    </>
  )
}

function MachineForm({
  id,
  heading,
  submitLabel,
  initialName = '',
  initialUrl = '',
  pending,
  error,
  onCancel,
  onSubmit,
}: {
  id: string
  heading: string
  submitLabel: string
  initialName?: string
  initialUrl?: string
  pending: boolean
  error: unknown
  onCancel: () => void
  onSubmit: (values: { name?: string; url: string; token?: string }) => void
}) {
  const [name, setName] = useState(initialName)
  const [url, setUrl] = useState(initialUrl)
  const [token, setToken] = useState('')
  const [urlTouched, setUrlTouched] = useState(false)
  const nameId = useId()
  const urlId = useId()
  const tokenId = useId()
  const errorId = useId()
  const headingId = useId()

  const urlInvalid =
    Boolean(error) || (urlTouched && !/^https?:\/\/\S+$/i.test(url.trim()))

  return (
    <form
      id={id}
      aria-labelledby={headingId}
      className="flex flex-col gap-3 px-3 py-3"
      onSubmit={(event) => {
        event.preventDefault()
        setUrlTouched(true)
        if (!url.trim()) return
        onSubmit({
          ...(name.trim() ? { name: name.trim() } : {}),
          url: url.trim(),
          ...(token.trim() ? { token: token.trim() } : {}),
        })
      }}
    >
      <span id={headingId} className="sr-only">
        {heading}
      </span>
      <div className="grid gap-2.5 sm:grid-cols-3">
        <div className="flex flex-col gap-1">
          <label htmlFor={nameId} className="text-xs text-ink-muted">
            Name
          </label>
          <Input
            id={nameId}
            name="name"
            type="text"
            autoComplete="off"
            placeholder="e.g. RunPod GPU"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor={urlId} className="text-xs text-ink-muted">
            URL
          </label>
          <Input
            id={urlId}
            name="url"
            type="url"
            required
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
            placeholder="https://api.runpod.ai"
            aria-invalid={urlInvalid}
            aria-describedby={error ? errorId : undefined}
            value={url}
            onBlur={() => setUrlTouched(true)}
            onChange={(event) => setUrl(event.target.value)}
            className="font-mono"
          />
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor={tokenId} className="text-xs text-ink-muted">
            API key / token
          </label>
          <Input
            id={tokenId}
            name="token"
            type="password"
            autoComplete="new-password"
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
            placeholder="Optional"
            value={token}
            onChange={(event) => setToken(event.target.value)}
            className="font-mono"
          />
        </div>
      </div>
      <div className="flex items-center gap-2">
        <Button type="submit" size="sm" className="h-9" disabled={pending}>
          {pending ? 'Checking...' : submitLabel}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-9"
          onClick={onCancel}
        >
          Cancel
        </Button>
      </div>
      {Boolean(error) && (
        <p id={errorId} role="alert" className="text-sm text-redwood">
          {describeError(error)}
        </p>
      )}
    </form>
  )
}
