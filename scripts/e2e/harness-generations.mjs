// Opt-in mounted acceptance. The browser speaks only to the running UI;
// Theorem supplies every harness, projection, candidate, receipt and job.
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { API } from './config.mjs'
import { check, finish, open, READ } from './lib.mjs'

const api = '/api/generations/v1'
function required(name) {
  const value = process.env[name]
  assert.ok(value, `Set ${name} for this disposable stack.`)
  return value
}

if (process.env.E2E_HARNESS_GENERATIONS !== '1') {
  console.log(
    'SKIP harness generations live acceptance (opt in with E2E_HARNESS_GENERATIONS=1)',
  )
  process.exit(0)
}

required('E2E_DATA_DIR')
required('E2E_UI_PORT')
required('E2E_API_PORT')
// Fail closed if the nominated native listener is missing or predates this
// contract. This unauthenticated probe never sends any fixture credentials.
const native = await fetch(`${API}${api}/harnesses`, {
  redirect: 'manual',
  signal: AbortSignal.timeout(5_000),
}).catch(() => {
  throw new Error(`Native Generations listener unavailable at ${API}`)
})
assert.ok(
  [200, 401, 403].includes(native.status),
  `Native Generations discovery returned ${native.status}`,
)
const id = required('E2E_GENERATIONS_HARNESS')
const witnessExperience = process.env.E2E_GENERATIONS_WITNESS_EXPERIENCE
const qualified = witnessExperience
  ? undefined
  : required('E2E_GENERATIONS_QUALIFIED')
const inconclusive = witnessExperience
  ? undefined
  : required('E2E_GENERATIONS_INCONCLUSIVE')
if (!witnessExperience) assert.notEqual(qualified, inconclusive)
const evidenceOnly = process.env.E2E_GENERATIONS_READ_ONLY === '1'
const exerciseOffline = process.env.E2E_GENERATIONS_OFFLINE === '1'
const member = `${api}/harnesses/${encodeURIComponent(id)}`
const session = await open('/', {
  signInIfNeeded: !witnessExperience,
  ...(process.env.E2E_GENERATIONS_ACCOUNT
    ? { account: process.env.E2E_GENERATIONS_ACCOUNT }
    : {}),
})
const { page, context, browser } = session

function response(path, method = 'GET', query = () => true) {
  const pending = page.waitForResponse((reply) => {
    const url = new URL(reply.url())
    return (
      url.origin === new URL(page.url()).origin &&
      url.pathname === path &&
      reply.request().method() === method &&
      query(url)
    )
  }, READ)
  void pending.catch(() => {}) // keep another failing step from orphaning this listener
  return pending
}

async function json(pending) {
  const reply = await pending
  assert.ok(
    reply.ok(),
    `Native operation at ${new URL(reply.url()).pathname} returned ${reply.status()}`,
  )
  return reply.json()
}

async function waitForWorker(experimentId) {
  const timeout = Number(
    process.env.E2E_GENERATIONS_WORKER_TIMEOUT_MS ?? 120_000,
  )
  assert.ok(Number.isFinite(timeout) && timeout > 0)
  const deadline = Date.now() + timeout
  const refresh = page.getByRole('button', {
    name: 'Refresh workspace',
    exact: true,
  })
  do {
    const listed = response(member + '/experiments')
    await refresh.click(READ)
    const { experiments } = await json(listed)
    const job = experiments.find((item) => item.experiment_id === experimentId)
    assert.ok(
      job,
      'authorized job must remain in the persistent native experiment list',
    )
    if (['completed', 'inconclusive'].includes(job.state.status)) return job
    assert.ok(
      ['authorized_queued', 'running'].includes(job.state.status),
      `Worker stopped as ${job.state.status}`,
    )
    await delay(Math.min(2_000, Math.max(0, deadline - Date.now())))
  } while (Date.now() < deadline)
  assert.fail(
    'The native experiment did not settle from the real worker before the deadline.',
  )
}

// Subscribe before entering the route so fast real responses are observed.
const privateCardReply = response(
  member + '/card',
  'GET',
  (url) => url.searchParams.get('audience') === 'private',
)
const publicCardReply = response(
  member + '/card',
  'GET',
  (url) => url.searchParams.get('audience') === 'public_redacted',
)
const candidatesReply = response(member + '/candidates')
const listReply = witnessExperience ? response(api + '/harnesses') : undefined
const lineageReply = witnessExperience
  ? response(member + '/lineage')
  : undefined
const evidenceReplies = []
page.on('response', (reply) => {
  const path = new URL(reply.url()).pathname
  if (path.startsWith(member + '/evaluations/') && reply.ok())
    evidenceReplies.push(reply)
})

try {
  if (witnessExperience) {
    const bootstrapUrl = new URL('/api/chat/v1/bootstrap', page.url()).href
    const anonymous = await browser.newContext()
    try {
      assert.equal(
        (await anonymous.request.get(bootstrapUrl, READ)).status(),
        401,
      )
    } finally {
      await anonymous.close()
    }
    const authenticated = await context.request.get(bootstrapUrl, READ)
    assert.equal(authenticated.status(), 200)
    const owner = await authenticated.json()
    assert.equal(owner.tenantId, required('E2E_GENERATIONS_WITNESS_TENANT'))
    assert.ok(owner.principalId)
    check(
      'real unsigned browser refusal and owner-bound sealed browser session',
      true,
    )
  }
  await page.getByRole('button', { name: /^Account(?:,|$)/ }).click(READ)
  await page
    .getByRole('menuitem', { name: 'Settings', exact: true })
    .click(READ)
  const settingsNav = page
    .getByRole('navigation', { name: 'Settings', exact: true })
    .filter({ visible: true })
  await settingsNav
    .getByRole('link', { name: 'Harness Generations' })
    .click(READ)
  await page.waitForURL((url) => url.pathname === '/settings/generations', READ)

  const picker = page.getByRole('combobox', { name: 'Harness', exact: true })
  await picker.or(page.getByTestId('genesis-card')).first().waitFor(READ)
  if (await picker.count()) await picker.selectOption(id, READ)
  const [privateCard, publicCard, { candidates }] = await Promise.all([
    json(privateCardReply),
    json(publicCardReply),
    json(candidatesReply),
  ])
  const card = page.getByRole('region', { name: 'Harness Genesis Card' })
  assert.equal(privateCard.front.private_harness_id, id)
  assert.equal(privateCard.front.audience, 'private')
  assert.equal(publicCard.front.audience, 'public_redacted')
  assert.equal(publicCard.lineage.audience, 'public_redacted')
  assert.equal(publicCard.front.private_harness_id, undefined)
  assert.ok(
    publicCard.lineage.nodes.every((node) => node.private_label === undefined),
  )

  await card.getByRole('button', { name: 'Switch to Public Redacted' }).click()
  await card
    .getByText(publicCard.front.accessible_summary, { exact: true })
    .waitFor(READ)
  const downloaded = page.waitForEvent('download', READ)
  await card.getByRole('button', { name: 'Share Redacted Card' }).click()
  const download = await downloaded
  const content = await download.createReadStream()
  const buffers = []
  for await (const chunk of content) buffers.push(chunk)
  const sharedText = Buffer.concat(buffers).toString('utf8')
  assert.deepEqual(JSON.parse(sharedText), publicCard)
  assert.ok(!sharedText.includes(id))
  for (const node of privateCard.lineage.nodes) {
    if (node.private_label) assert.ok(!sharedText.includes(node.private_label))
  }
  await card.getByRole('button', { name: 'Flip to Lineage Graph' }).click()
  assert.equal(
    await card.getByTestId('current-pointer').textContent(READ),
    publicCard.lineage.current_node_id,
  )
  check(
    'real Settings navigation, native redacted projection and exact public download',
    true,
  )

  await page.getByRole('button', { name: 'Evolution', exact: true }).click()
  const qualifiedAdopt = qualified
    ? page.getByTestId(`adopt-${qualified}`)
    : undefined
  if (witnessExperience) {
    const [{ harnesses }, lineage] = await Promise.all([
      json(listReply),
      json(lineageReply),
    ])
    assert.ok(
      harnesses.some(
        (entry) =>
          entry.harness_id === id &&
          entry.tenant_id === required('E2E_GENERATIONS_WITNESS_TENANT'),
      ),
    )
    const restore = Object.values(lineage.adoption_receipts_by_id).find(
      (receipt) =>
        receipt.kind.kind === 'restoration' &&
        receipt.new_ordinal === privateCard.front.generation_ordinal,
    )
    assert.ok(
      restore,
      'the browser fixture must be the restored native witness',
    )
    const receipts = page.getByText('Adoption receipts', { exact: true })
    await receipts.click(READ)
    await page.getByText(new RegExp(restore.receipt_id)).waitFor(READ)
    const closed = candidates.find(
      (candidate) =>
        candidate.qualification.status === 'qualified' &&
        candidate.selection_state.status === 'adopted',
    )
    assert.ok(
      closed,
      'the prior native witness adoption should still be inspectable',
    )
    assert.equal(
      await page.getByTestId(`adopt-${closed.candidate_digest}`).isEnabled(),
      false,
    )
    check(
      'restored lineage is rendered and the previously adopted candidate cannot be adopted again',
      true,
    )
  } else {
    const qualifiedBranch = candidates.find(
      (candidate) => candidate.candidate_digest === qualified,
    )
    const inconclusiveBranch = candidates.find(
      (candidate) => candidate.candidate_digest === inconclusive,
    )
    assert.equal(qualifiedBranch?.qualification.status, 'qualified')
    assert.equal(inconclusiveBranch?.qualification.status, 'inconclusive')
    const inconclusiveAdopt = page.getByTestId(`adopt-${inconclusive}`)
    await qualifiedAdopt.waitFor(READ)
    await inconclusiveAdopt.waitFor(READ)
    assert.equal(await qualifiedAdopt.isEnabled(), true)
    assert.equal(await inconclusiveAdopt.isEnabled(), false)
    const evaluation = evidenceReplies.find((reply) =>
      new URL(reply.url()).pathname.endsWith(
        '/' +
          encodeURIComponent(
            qualifiedBranch.qualification.evaluation_receipt_id,
          ),
      ),
    )
    assert.ok(
      evaluation,
      'the mounted workspace must fetch the persisted qualification receipt',
    )
    const evidence = await evaluation.json()
    assert.equal(
      evidence.incumbent_ordinal,
      privateCard.front.generation_ordinal,
    )
    assert.equal(evidence.receipt.candidate_digest, qualified)
    assert.equal(evidence.receipt.verdict.status, 'qualified')
    check('real independent receipt enables only the qualified candidate', true)
  }

  if (exerciseOffline) {
    await context.setOffline(true)
    try {
      await page.getByRole('button', { name: 'Refresh workspace' }).click()
      await page.getByRole('alert').first().waitFor(READ)
    } finally {
      await context.setOffline(false)
    }
    await page
      .getByRole('button', { name: 'Retry', exact: true })
      .first()
      .click(READ)
    if (qualifiedAdopt) {
      await qualifiedAdopt.waitFor(READ)
      assert.equal(await qualifiedAdopt.isEnabled(), true)
    } else {
      await page.getByTestId('evolution-workspace').waitFor(READ)
    }
    check(
      'offline refusal is visible and online retry re-reads native authority',
      true,
    )
  }

  if (!evidenceOnly) {
    // Actual worker dispatch. The opt-in stack must have a configured lab and
    // evaluator/optimizer pins that it supports. No fabricated worker state.
    await page.getByTestId('evolution-workspace').waitFor(READ)
    const evaluator = required('E2E_GENERATIONS_EVALUATOR')
    const optimizer = required('E2E_GENERATIONS_OPTIMIZER')
    const toggle = page.getByRole('button', {
      name: 'Enable Personal Evolution',
      exact: true,
    })
    if (await toggle.isVisible()) {
      const enabled = response(member + '/evolution', 'POST')
      await toggle.click()
      assert.equal((await json(enabled)).evolution_enabled, true)
    }
    if (witnessExperience) {
      const example = page.getByTestId(`experience-${witnessExperience}`)
      await example.getByRole('checkbox').check(READ)
    }
    await page
      .getByRole('button', {
        name: 'Choose Evolutionary Direction',
        exact: true,
      })
      .click(READ)
    const panel = page.getByTestId('experiment-authoring-panel')
    // Real key events are needed for controlled inputs on stock Firefox BiDi.
    for (const [label, value] of [
      [
        'Objective',
        witnessExperience
          ? 'Mounted browser witness: remove duplicate instruction lines'
          : 'Mounted acceptance: assess the configured sandbox harness',
      ],
      ['Task family', required('E2E_GENERATIONS_TASK_FAMILY')],
      ['Evaluator pin', evaluator],
      ['Optimizer pin', optimizer],
      ['Budget Cap (units)', required('E2E_GENERATIONS_BUDGET')],
    ]) {
      const input = panel.getByLabel(label)
      await input.press('ControlOrMeta+A')
      await input.pressSequentially(value)
      assert.equal(
        await input.inputValue(),
        value,
        `Draft field ${label} was not updated`,
      )
    }
    if (process.env.E2E_GENERATIONS_PURPOSE)
      await panel
        .getByTestId('purpose-select')
        .selectOption(process.env.E2E_GENERATIONS_PURPOSE)
    if (process.env.E2E_GENERATIONS_LOCALITY)
      await panel
        .getByTestId('locality-select')
        .selectOption(process.env.E2E_GENERATIONS_LOCALITY)
    if (witnessExperience) {
      await panel.getByLabel('Model binding').selectOption('fixture/hg-model')
      await panel
        .getByLabel('Permitted component role')
        .selectOption('foreground')
    }
    const consent = witnessExperience
      ? response(member + '/consents', 'POST')
      : undefined
    const authorization = response(member + '/experiments', 'POST')
    const authorize = panel.getByRole('button', {
      name: 'Authorize Experiment',
      exact: true,
    })
    assert.ok(
      await authorize.isEnabled(),
      'The actual authoring form refused to enable authorization.',
    )
    await authorize.click()
    if (consent) {
      const granted = await json(consent)
      assert.deepEqual(granted.experience_ids, [witnessExperience])
      assert.deepEqual(granted.allowed_localities, ['local_only'])
    }
    const { experiment, job } = await json(authorization)
    assert.ok(
      job?.job_id,
      'native API must return the real worker submission receipt',
    )
    assert.equal(experiment?.state?.status, 'running')
    assert.equal(experiment.state.external_job_id, job.job_id)
    if (witnessExperience)
      assert.deepEqual(Object.keys(experiment.pinned_source_digests), [
        witnessExperience,
      ])
    await page
      .getByRole('region', { name: 'Experiments', exact: true })
      .getByText(new RegExp(experiment.experiment_id))
      .waitFor(READ)
    const settled = await waitForWorker(experiment.experiment_id)
    if (witnessExperience) {
      assert.equal(settled.state.status, 'completed')
      assert.equal(settled.result.worker_job_id, job.job_id)
      assert.equal(settled.result.measured_cost_units, 0)
      assert.match(settled.result.artifact_sha256, /^(?:sha256:)?[a-f0-9]{64}$/)
      check(
        'native callback binds the same zero-spend worker job and a verified artifact',
        true,
      )
    }
    await page
      .getByRole('region', { name: 'Experiments', exact: true })
      .getByText(
        new RegExp(`${experiment.experiment_id}.*${settled.state.status}`),
      )
      .waitFor(READ)
    check(
      'mounted authorization returns a real worker job and displays its persisted callback settlement',
      true,
    )

    if (witnessExperience) {
      console.log(
        'NOT RUN browser adoption (shared witness already completed and restored the native adoption)',
      )
    } else {
      const adoption = response(member + '/adopt', 'POST')
      await qualifiedAdopt.click(READ)
      const adopted = await json(adoption)
      assert.equal(
        adopted.identity.current_adopted_composition_digest,
        qualified,
      )
      assert.equal(
        adopted.identity.current_generation_ordinal,
        privateCard.front.generation_ordinal + 1,
      )
      assert.equal(adopted.receipt.adopted_composition_digest, qualified)
      await page
        .getByText(
          new RegExp(
            `Runtime ready at Generation ${adopted.identity.current_generation_ordinal}`,
          ),
        )
        .waitFor(READ)
      check('mounted adoption activates only the qualified candidate', true)
    }
  } else {
    console.log(
      'NOT RUN worker dispatch and adoption mutations (read-only mode)',
    )
  }
} catch (error) {
  await browser.close()
  throw error
}

await finish(session)
