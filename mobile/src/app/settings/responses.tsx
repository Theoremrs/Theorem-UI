// SOURCING: chat.responseStyles (list, getSelection, setSelection), chat.preferences (get, replace with
// If-Match), chat.threads (get, update generation with If-Match), chat.projects through loadProjects;
// react-native ActionSheetIOS and Alert. Owners and rules: features/settings/registry.ts.
// Configured and effective values are shown side by side; clearing a scope writes null (or removes
// the field) at that scope only, so the parent shows through and is never overwritten.
import { useState } from 'react'
import { ActionSheetIOS, Alert } from 'react-native'
import { Stack, router, useLocalSearchParams } from 'expo-router'
import { loadProjects } from '@/features/chat/threads'
import { type GenerationField, type SettingValueState, effectiveGeneration, nextGeneration, settingValueLabel } from '@/features/settings/registry'
import { describeError, mutate, statusOf, theorem, type Theorem } from '@/lib/theorem'
import { useRequest } from '@/lib/use-request'
import { Row } from '@/ui/row'
import { Screen, Section } from '@/ui/screen'
import { Text } from '@/ui/text'
import { Unavailable } from '@/ui/unavailable'

const FIELD_CHOICES: Record<Exclude<GenerationField, 'maxOutputTokens'>, { label: string; values: string[] }> = {
  effort: { label: 'Reasoning effort', values: ['low', 'medium', 'high', 'xhigh', 'max'] },
  responseDetail: { label: 'Response detail', values: ['concise', 'balanced', 'thorough'] },
}
const SOURCE_WORDS = { conversation: 'this conversation', project: 'the project', account: 'your account', builtin: 'Theorem’s default', model: 'the model' } as const

function choose(title: string, options: string[], onPick: (index: number) => void, destructiveLast = false) {
  const labels = [...options, 'Cancel']
  ActionSheetIOS.showActionSheetWithOptions(
    { title, options: labels, cancelButtonIndex: labels.length - 1, ...(destructiveLast ? { destructiveButtonIndex: options.length - 1 } : {}) },
    (index) => index < options.length && onPick(index),
  )
}

export default function ResponsesSettings() {
  const params = useLocalSearchParams<{ thread?: string; project?: string }>()
  const projects = useRequest(loadProjects, [])
  const [projectId, setProjectId] = useState(params.project)
  const project = projects.data?.find((item) => item.projectId === projectId) ?? projects.data?.[0]
  const catalog = useRequest(() => theorem().chat.responseStyles.list(), [])
  const selection = useRequest(
    () => theorem().chat.responseStyles.getSelection({ ...(params.thread ? { threadId: params.thread } : {}), ...(project ? { projectId: project.projectId } : {}) }),
    [params.thread, project?.projectId],
  )
  const preferences = useRequest(() => theorem().chat.preferences.get(), [])
  const thread = useRequest(() => (params.thread ? theorem().chat.threads.get({ threadId: params.thread }) : Promise.resolve(undefined)), [params.thread])
  const [edits, setEdits] = useState<Record<string, SettingValueState<string>>>({})
  const [error, setError] = useState<string>()

  const styles = catalog.data?.styles ?? []
  const styleName = (id: string | null | undefined) => (id ? (styles.find((style) => style.id === id)?.name ?? id) : null)

  // --- response style ----------------------------------------------------------
  const setStyle = (scope: Theorem.ResponseStyleScope, style: string | null) => {
    setError(undefined)
    void mutate(globalThis.crypto.randomUUID(), (headers) =>
      theorem().chat.responseStyles.setSelection({
        scope,
        style,
        ...(scope === 'conversation' && params.thread ? { threadId: params.thread } : {}),
        ...(scope === 'project' && project ? { projectId: project.projectId } : {}),
        ...headers,
      }),
    ).then(selection.reload, (failure: unknown) => {
      selection.reload()
      setError(`Response style not changed: ${describeError(failure)}`)
    })
  }
  const pickStyle = (scope: Theorem.ResponseStyleScope, configured: string | null, parentWord: string) =>
    choose(
      `Response style for ${scope === 'conversation' ? 'this conversation' : scope === 'project' ? (project?.title ?? 'the project') : 'your account'}`,
      [...styles.map((style) => (style.id === configured ? `✓ ${style.name}` : style.name)), ...(configured ? [`Clear (use ${parentWord})`] : [])],
      (index) => setStyle(scope, index < styles.length ? (styles[index]?.id ?? null) : null),
      !!configured,
    )

  // --- generation ----------------------------------------------------------------
  const prefs = preferences.data
  const conversationGeneration = thread.data?.thread.generation
  const writeAccount = (field: GenerationField, value: string | null) => {
    if (!prefs) return
    const editKey = `account.${field}`
    const confirmed = String(prefs.generation?.[field] ?? '')
    setEdits((current) => ({ ...current, [editKey]: { kind: 'saving', confirmed, pending: value ?? '' } }))
    void mutate(globalThis.crypto.randomUUID(), (headers) =>
      theorem().chat.preferences.replace({
        ...prefs,
        generation: nextGeneration(prefs.generation as never, field, value) as Theorem.GenerationSettings,
        'If-Match': `"${prefs.revision}"`,
        ...headers,
      }),
    ).then(
      () => {
        setEdits(({ [editKey]: _done, ...rest }) => rest)
        preferences.reload()
      },
      (failure: unknown) => {
        const reason = statusOf(failure) === 412 ? 'changed elsewhere; the saved value is shown' : describeError(failure)
        setEdits((current) => ({ ...current, [editKey]: { kind: 'unsaved', confirmed, pending: value ?? '', reason } }))
        preferences.reload()
      },
    )
  }
  const writeConversation = (field: GenerationField, value: string | null) => {
    const current = thread.data?.thread
    if (!current) return
    void mutate(globalThis.crypto.randomUUID(), (headers) =>
      theorem().chat.threads.update({
        threadId: current.threadId,
        'If-Match': `"${current.revision}"`,
        generation: nextGeneration(current.generation as never, field, value) as Theorem.GenerationSettings,
        ...headers,
      }),
    ).then(thread.reload, (failure: unknown) => {
      thread.reload()
      setError(`Conversation setting not changed: ${describeError(failure)}`)
    })
  }

  const fieldRows = (field: Exclude<GenerationField, 'maxOutputTokens'>) => {
    const { label, values } = FIELD_CHOICES[field]
    const effective = effectiveGeneration(field, conversationGeneration as never, prefs?.generation as never)
    const accountValue = prefs?.generation?.[field] ?? null
    const conversationValue = conversationGeneration?.[field] ?? null
    const accountEdit = edits[`account.${field}`]
    return (
      <Section key={field} title={label}>
        <Row
          wrap
          title="In effect"
          detail={effective.value === null ? 'The model decides' : `${String(effective.value)}, from ${SOURCE_WORDS[effective.source]}`}
        />
        {params.thread ? (
          <Row
            wrap
            title="This conversation"
            detail={conversationValue === null ? `Not set: uses ${accountValue === null ? 'the model' : 'your account'}` : String(conversationValue)}
            onPress={() =>
              choose(`${label} for this conversation`, [...values, ...(conversationValue !== null ? ['Clear (use your account)'] : [])], (index) =>
                writeConversation(field, index < values.length ? (values[index] ?? null) : null),
              true)
            }
          />
        ) : null}
        <Row
          wrap
          title="Your account"
          detail={accountEdit ? settingValueLabel(accountEdit, (value) => value || 'not set') : accountValue === null ? 'Not set: the model decides' : String(accountValue)}
          detailTone={accountEdit?.kind === 'unsaved' ? 'error' : 'muted'}
          onPress={
            prefs
              ? () =>
                  choose(`${label} for your account`, [...values, ...(accountValue !== null ? ['Clear (the model decides)'] : [])], (index) =>
                    writeAccount(field, index < values.length ? (values[index] ?? null) : null),
                  true)
              : undefined
          }
        />
      </Section>
    )
  }

  const effectiveStyle = selection.data?.effective
  return (
    <Screen scroll>
      <Stack.Screen options={{ title: 'Responses and models' }} />
      {error ? <Text tone="error" style={{ padding: 16 }}>{error}</Text> : null}

      <Section title="Response style">
        {catalog.status === 'failed' ? <Row wrap title="Could not load styles" detail={describeError(catalog.error)} onPress={catalog.reload} /> : null}
        {selection.status === 'failed' ? <Row wrap title="Could not load the selection" detail={describeError(selection.error)} onPress={selection.reload} /> : null}
        {effectiveStyle ? <Row wrap title="In effect" detail={`${effectiveStyle.name}, from ${SOURCE_WORDS[effectiveStyle.source]}`} /> : null}
        {selection.data && params.thread ? (
          <Row
            wrap
            title="This conversation"
            detail={styleName(selection.data.conversation) ?? 'Not set: uses the project or your account'}
            onPress={() => pickStyle('conversation', selection.data!.conversation, 'the project or your account')}
          />
        ) : null}
        {selection.data && project ? (
          <Row
            wrap
            title={`Project: ${project.title}`}
            detail={styleName(selection.data.project) ?? 'Not set: uses your account'}
            onPress={() => pickStyle('project', selection.data!.project, 'your account')}
            onLongPress={() =>
              projects.data &&
              choose('Project', projects.data.map((item) => item.title), (index) => setProjectId(projects.data?.[index]?.projectId))
            }
            accessibilityHint="Long press to choose another project"
          />
        ) : null}
        {selection.data ? (
          <Row
            wrap
            title="Your account"
            detail={styleName(selection.data.account) ?? 'Not set: uses Theorem’s default'}
            onPress={() => pickStyle('account', selection.data!.account, 'Theorem’s default')}
          />
        ) : null}
      </Section>

      {prefs || preferences.status === 'loading' ? (
        <>
          {fieldRows('effort')}
          {fieldRows('responseDetail')}
          <Section title="Models">
            <Row
              wrap
              title="Default model"
              detail={prefs?.defaultModel ?? 'Not set: Theorem chooses'}
              onPress={
                prefs
                  ? () =>
                      Alert.prompt(
                        'Default model',
                        'As provider/model. Leave empty to let Theorem choose.',
                        (text) => {
                          const next = text.trim() || null
                          void mutate(globalThis.crypto.randomUUID(), (headers) =>
                            theorem().chat.preferences.replace({ ...prefs, defaultModel: next, 'If-Match': `"${prefs.revision}"`, ...headers }),
                          ).then(preferences.reload, (failure: unknown) => {
                            preferences.reload()
                            setError(`Default model not changed: ${statusOf(failure) === 412 ? 'it changed elsewhere; the saved value is shown.' : describeError(failure)}`)
                          })
                        },
                        'plain-text',
                        prefs.defaultModel ?? '',
                      )
                  : undefined
              }
            />
          </Section>
        </>
      ) : (
        <Unavailable title="Account preferences unavailable" reason={preferences.status === 'failed' ? describeError(preferences.error) : 'Loading…'} />
      )}

      <Section title="Not on this page">
        <Row wrap title="Project-level effort and detail" detail="Theorem keeps these per conversation and per account only; a project cannot set them." />
        <Row wrap title="Archived conversations" detail="In Conversations, the archive button lists archived and recently deleted conversations." onPress={() => router.push('/chat/history')} />
      </Section>
    </Screen>
  )
}
