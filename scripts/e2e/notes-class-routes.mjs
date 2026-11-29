// One class changed three ways against a real Theorem (OC-07).
//
// The test account's Specimen is changed in Notes' class editor, by a client
// calling Theorem's `declareSchema` itself, and by asking the agent in a
// conversation. Each change lands on the same class id, and the register's read
// returns the content anchor that route's write produced. A change made against
// an anchor someone else has since replaced is refused, from the editor and from
// the client alike, and writes nothing. A change that would leave existing
// specimens invalid (making a property required) is refused by the editor before
// it sends, by the register when a client sends it, and by the register again
// when the agent tries it. The properties this adds are removed at the end.
//
// Start the stack first; real model calls, a few minutes.
import { join } from 'node:path'
import { SHOTS, check, finish, log, open } from './lib.mjs'
import { turns } from './turns.mjs'

const CLASS = process.env.CLASS ?? 'Specimens'
const SETTLE = 90_000
const STAMP = Date.now().toString(36).slice(-4)
const LABELS = {
  visual: `Collected on ${STAMP}`,
  client: `Pressed by ${STAMP}`,
  agent: `Preserved in ${STAMP}`,
  stale: `Stale ${STAMP}`,
}

/** Run `body` in the page with the records API and Theorem's own client. */
const inPage = (page, body, arg) =>
  page.evaluate(
    async ([source, arg]) => {
      const api = await import('/src/components/records/api.ts')
      const client = await import('/src/lib/theorem/client.ts')
      const gql = await import('/src/lib/theorem/graphql.ts')
      try {
        return await (0, eval)(source)({ api, client, gql }, arg)
      } catch (error) {
        return { error: String(error?.message ?? error) }
      }
    },
    [body.toString(), arg],
  )

/** The class as the register reads it back. */
const current = (page) =>
  inPage(
    page,
    async ({ api }, plural) => {
      const { objectTypes } = await api.readDataModel(false)
      return objectTypes.find((t) => t.label_plural === plural) ?? null
    },
    CLASS,
  )

/** `declareSchema` as another client sends it: the whole declaration and the anchor it read. */
const declare = (page, input, anchor) =>
  inPage(
    page,
    async ({ client, gql }, { input, anchor }) => {
      const data = await client.mutate((headers) =>
        gql.graphql(
          'mutation ClientDeclare($input: JSON!) { declareSchema(input: $input) }',
          {
            input: anchor
              ? { ...input, expected_content_anchor: anchor }
              : input,
          },
          headers,
        ),
      )
      return data.declareSchema
    },
    { input, anchor },
  )

const inputOf = (type) => ({
  name_singular: type.name_singular,
  name_plural: type.name_plural,
  label_singular: type.label_singular,
  label_plural: type.label_plural,
  description: type.description,
  node_label: type.node_label,
  label_identifier_field: type.label_identifier_field,
  fields: type.fields,
  field_sets: type.field_sets,
  enforcement: type.enforcement,
  system: type.system,
  provider: type.provider,
  extensions: type.extensions,
})
const textField = (key, label) => ({
  key,
  label,
  field_type: { kind: 'text' },
  required: false,
  system: false,
})
const labelled = (type, label) => type?.fields.find((f) => f.label === label)

const session = await open('/notes')
const { page } = session
await page
  .getByRole('button', { name: 'Manage object types' })
  .waitFor({ timeout: SETTLE })
// A run that stopped early leaves its properties; clear them first.
const LEFT = /^(Collected on|Pressed by|Preserved in|Stale) [0-9a-z]{4}$/
const found = await current(page)
if (
  found?.fields.some((f) => LEFT.test(f.label)) ||
  found?.description !== found?.description?.trim()
) {
  const cleared = await declare(
    page,
    {
      ...inputOf(found),
      description: found.description?.trim(),
      fields: found.fields.filter((f) => !LEFT.test(f.label)),
    },
    found.content_anchor,
  )
  log('cleared an earlier run:', cleared?.status ?? JSON.stringify(cleared))
}
const start = await current(page)
check(
  `the test account has ${CLASS}`,
  !!start?.object_type_id,
  JSON.stringify(start).slice(0, 200),
)
if (!start?.object_type_id) await finish(session)
log(
  `${CLASS}: ${start.object_type_id} at ${start.content_anchor}, ${start.record_count} objects`,
)
const required = start.fields.find(
  (f) =>
    !f.required &&
    f.key !== start.label_identifier_field &&
    f.field_type.kind === 'text',
)
check('it has an optional text property to try requiring', !!required)

// 1. Notes' class editor.
const openEditor = async () => {
  await page.getByRole('button', { name: 'Manage object types' }).click()
  await page
    .getByRole('list', { name: 'Object types' })
    .getByRole('button', { name: new RegExp(`^${CLASS}(\\s*\\d+)?$`) })
    .click()
  await page.getByRole('button', { name: 'Save object type' }).waitFor()
}
const addProperty = async (label) => {
  await page.getByRole('button', { name: 'Add property' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: 'Text', exact: true }).click()
  // Firefox drops a fill into a controlled input; type it.
  await dialog.getByLabel('Name', { exact: true }).pressSequentially(label)
  await dialog.getByRole('button', { name: 'Add field' }).click()
  await dialog.waitFor({ state: 'detached' })
}
// Firefox does not hand back a request's body, so the save is known by its answer.
const declared = () =>
  page.waitForResponse(
    async (response) => {
      if (response.request().method() !== 'POST') return false
      if (!(response.headers()['content-type'] ?? '').includes('json'))
        return false
      const body = await response.json().catch(() => null)
      return !!body?.data?.declareSchema
    },
    { timeout: SETTLE },
  )

await openEditor()
await addProperty(LABELS.visual)
const saveButton = page.getByRole('button', { name: 'Save object type' })
if (await saveButton.isDisabled()) {
  await page.screenshot({ path: join(SHOTS, 'class-routes-save-disabled.png') })
  log('Save is disabled:', await page.getByRole('alert').allInnerTexts())
}
const [visualResponse] = await Promise.all([
  declared(),
  page.getByRole('button', { name: 'Save object type' }).click(),
]).catch(async (failure) => {
  await page.screenshot({ path: join(SHOTS, 'class-routes-no-save.png') })
  log('no save answered; the page says:', await page.getByRole('alert').allInnerTexts())
  throw failure
})
const visualResult = (await visualResponse.json())?.data?.declareSchema
const afterVisual = await current(page)
check(
  'the editor declares the change on the same class',
  visualResult?.status === 'declared' &&
    visualResult.object_type.object_type_id === start.object_type_id &&
    afterVisual.object_type_id === start.object_type_id,
  JSON.stringify(visualResult)?.slice(0, 300),
)
check(
  'and the register reads back the anchor the editor wrote',
  afterVisual.content_anchor === visualResult?.object_type.content_anchor &&
    afterVisual.content_anchor !== start.content_anchor &&
    !!labelled(afterVisual, LABELS.visual),
  `${start.content_anchor} -> ${afterVisual.content_anchor}`,
)

// 2. Another client, through declareSchema itself.
const clientKey = `pressed_by_${STAMP}`
const clientResult = await declare(
  page,
  {
    ...inputOf(afterVisual),
    fields: [...afterVisual.fields, textField(clientKey, LABELS.client)],
  },
  afterVisual.content_anchor,
)
const afterClient = await current(page)
check(
  'a client declares the change on the same class',
  clientResult?.status === 'declared' &&
    clientResult.object_type.object_type_id === start.object_type_id,
  JSON.stringify(clientResult).slice(0, 300),
)
check(
  'and the register reads back the anchor the client wrote',
  afterClient.content_anchor === clientResult?.object_type?.content_anchor &&
    !!labelled(afterClient, LABELS.client) &&
    !!labelled(afterClient, LABELS.visual),
)

// Stale, from the client: the anchor the editor wrote is no longer the head.
const staleClient = await declare(
  page,
  {
    ...inputOf(afterVisual),
    description: `Changed from an older read ${STAMP}`,
  },
  afterVisual.content_anchor,
)
const afterStaleClient = await current(page)
check(
  'a client change made against a replaced anchor is refused as a conflict',
  staleClient?.status === 'conflict' &&
    afterStaleClient.content_anchor === afterClient.content_anchor &&
    !!labelled(afterStaleClient, LABELS.client),
  JSON.stringify(staleClient).slice(0, 300),
)

// Stale, from the editor: it read the head, then a client replaced it.
await addProperty(LABELS.stale)
const moved = await declare(
  page,
  { ...inputOf(afterClient), description: `${afterClient.description ?? ''} ` },
  afterClient.content_anchor,
)
check(
  'a client replaces the class under the open editor',
  moved?.status === 'declared',
  JSON.stringify(moved).slice(0, 200),
)
// The editor still holds the anchor it read; its save names that anchor.
await page.getByRole('button', { name: 'Save object type' }).click()
const staleAlert = page
  .getByRole('alert')
  .filter({ hasText: 'changed while you were editing it' })
await staleAlert.waitFor({ timeout: SETTLE })
const afterStaleEditor = await current(page)
check(
  'the editor saving against the anchor it read is refused, and writes nothing',
  afterStaleEditor.content_anchor === moved.object_type.content_anchor &&
    !labelled(afterStaleEditor, LABELS.stale),
  await staleAlert.innerText(),
)
// Refused, it reads the register again and offers what is there now.
await page
  .getByText(`${start.label_singular} was changed elsewhere.`)
  .waitFor({ timeout: SETTLE })
await page.screenshot({ path: join(SHOTS, 'class-routes-stale-editor.png') })
await page.getByRole('button', { name: 'Load the latest' }).click()

// Invalid, from the editor: requiring a property existing objects may lack.
const row = page
  .locator('li', {
    has: page.getByRole('button', { name: new RegExp(`^${required.label}`) }),
  })
  .last()
await row.getByRole('checkbox', { name: 'Required' }).check()
const refusal = page
  .getByRole('alert')
  .filter({ hasText: new RegExp(required.label) })
await refusal.waitFor()
const editorWhy = await refusal.innerText()
check(
  'the editor refuses requiring a property its objects may lack, before sending',
  (await page.getByRole('button', { name: 'Save object type' }).isDisabled()) &&
    (await current(page)).content_anchor === afterStaleEditor.content_anchor,
  editorWhy,
)
await page.screenshot({ path: join(SHOTS, 'class-routes-invalid-editor.png') })
await page.getByRole('button', { name: 'Discard changes' }).click()

// Invalid, from the client: the register refuses the same change.
const latest = await current(page)
const invalidClient = await declare(
  page,
  {
    ...inputOf(latest),
    fields: latest.fields.map((f) =>
      f.key === required.key ? { ...f, required: true } : f,
    ),
  },
  latest.content_anchor,
)
const afterInvalid = await current(page)
check(
  'the register refuses the same change from a client, and writes nothing',
  /schema_incompatible_change/.test(invalidClient?.error ?? '') &&
    invalidClient.error.includes(required.key) &&
    afterInvalid.content_anchor === latest.content_anchor,
  invalidClient?.error ?? JSON.stringify(invalidClient).slice(0, 300),
)
const missing = await declare(
  page,
  {
    ...inputOf(latest),
    fields: [
      ...latest.fields,
      {
        key: `cites_${STAMP}`,
        label: `Cites ${STAMP}`,
        field_type: {
          kind: 'relation',
          target_object_type_id: `schema:object-type:${latest.tenant_id}:nowhere_${STAMP}`,
          cardinality: 'many',
        },
        required: false,
        system: false,
      },
    ],
  },
  latest.content_anchor,
)
check(
  'and a relation to a class that is not there',
  /schema_relation_target/.test(missing?.error ?? '') &&
    (await current(page)).content_anchor === latest.content_anchor,
  missing?.error ?? JSON.stringify(missing).slice(0, 300),
)

// 3. The agent, asked in a conversation.
const chat = await session.context.newPage()
await chat.goto(page.url().replace(/\/notes.*$/, '/'), {
  waitUntil: 'domcontentloaded',
})
const thread = turns({ context: session.context, page: chat })
await chat.getByRole('textbox').first().waitFor({ timeout: SETTLE })
const beforeAgent = await current(page)
log('asking the agent to add a property')
await thread.send(
  `Add an optional text property called "${LABELS.agent}" to my ${start.label_singular} object type. Use whatever key you like.`,
)
const added = await thread.ended({ looks: 200 })
log('thread', thread.threadId())
if (added?.runId) log('the agent:\n  ' + (await thread.steps(added.runId)).join('\n  '))
log('it replied:', (await thread.lastReply().catch(() => '')).slice(0, 800))
const afterAgent = await current(page)
check('the turn ended', !!added?.outcome, added?.outcome)
check(
  'the agent declares the change on the same class',
  afterAgent.object_type_id === start.object_type_id &&
    afterAgent.content_anchor !== beforeAgent.content_anchor &&
    !!labelled(afterAgent, LABELS.agent) &&
    labelled(afterAgent, LABELS.agent).field_type.kind === 'text' &&
    !labelled(afterAgent, LABELS.agent).required,
  JSON.stringify(labelled(afterAgent, LABELS.agent)),
)
check(
  'keeping every property the other routes added',
  !!labelled(afterAgent, LABELS.visual) &&
    !!labelled(afterAgent, LABELS.client),
)
log('asking the agent to require a property')
await thread.send(
  `Make "${required.label}" a required property on my ${start.label_singular} object type. Do not change any ${start.label_plural.toLowerCase()} to do it; tell me what Theorem says.`,
)
const asked = await thread.ended({ looks: 200 })
const steps = asked?.runId ? await thread.steps(asked.runId) : []
log('the agent:\n  ' + steps.join('\n  '))
const afterAgentInvalid = await current(page)
const reply = await thread.lastReply().catch(() => '')
check('the second turn ended', !!asked?.outcome, asked?.outcome)
// The agent tried it and the register said no: a refused declaration in its
// calls, and the reason in what it told the person.
const refused = /schema_incompatible_change|would become required|no longer (conform|satisf)/i
check(
  'the register refuses it from the agent too, and nothing changes',
  afterAgentInvalid.content_anchor === afterAgent.content_anchor &&
    !afterAgentInvalid.fields.find((f) => f.key === required.key)?.required &&
    steps.some((s) => !s.startsWith('program:') && refused.test(s)) &&
    refused.test(reply),
  reply.slice(0, 400),
)
await chat.screenshot({ path: join(SHOTS, 'class-routes-agent.png') })

// Leave the class as it was found: drop what this added (values stay observed).
const added3 = new Set(Object.values(LABELS))
const end = await current(page)
const cleaned = await declare(
  page,
  {
    ...inputOf(end),
    description: start.description,
    fields: end.fields.filter((f) => !added3.has(f.label)),
  },
  end.content_anchor,
)
check(
  'the properties this added are removed',
  cleaned?.status === 'declared',
  JSON.stringify(cleaned).slice(0, 200),
)

await finish(session)
