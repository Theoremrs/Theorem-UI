// SOURCING: ./lib (playwright-core sign-in) and ./crm-records (the typed record API), as memory-discovery.mjs uses them.
//
// Made-up CRM records for reviewing the memory screens against memory-standin.mjs,
// under the ids the stand-in's beliefs point at. For UI review, never acceptance.
//
//   node scripts/e2e/memory-standin-seed.mjs
import { randomUUID } from 'node:crypto'
import { UI } from './config.mjs'
import { log, open } from './lib.mjs'
import { records, reset } from './crm-records.mjs'
import { turns } from './turns.mjs'

const session = await open('/')
const api = records(session)
const types = await reset(api)
const create = (type, input) =>
  api.verb(types[type].object_type_id, 'create_one', input)

await create('Organization', { id: 'org:standin-kiln', name: 'Kiln Street Studio', location: 'Portland' })
await create('Person', { id: 'person:standin-avery', name: 'Avery Quinn', organization: 'org:standin-kiln', role: 'Potter' })
await api.graphql('mutation Me($id: String!) { bindSelfPerson(recordId: $id) }', { id: 'person:standin-avery' })
await create('Person', { id: 'person:standin-noor', name: 'Noor Haddad', organization: 'org:standin-kiln', role: 'Runs the glaze workshop' })
await create('Person', { id: 'person:standin-sam', name: 'Sam Okafor', role: 'Print desk' })
await create('Commitment', {
  id: 'commitment:standin-materials',
  title: 'Send Noor the materials list',
  owed_by: 'person:standin-avery',
  owed_to: 'person:standin-noor',
  due: 'Friday, Dec 4',
  status: 'open',
})

const { writing } = turns(session)
const made = await session.context.request.fetch(`${UI}/api/chat/v1/projects`, {
  method: 'POST',
  headers: await writing({ 'Content-Type': 'application/json' }),
  data: { title: 'Workshop', clientProjectId: randomUUID() },
})
log('project', made.status())
log('seeded')
await session.browser.close()
